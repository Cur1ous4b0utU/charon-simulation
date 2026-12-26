"use strict";
const fs = require("fs"), path = require("path"), solc = require("solc");
process.env.BASE_SEPOLIA_RPC_URL ||= "http://127.0.0.1:1";
const ROOT = path.resolve(__dirname, "../..");
process.chdir(ROOT);
const { ethers, network } = require("hardhat");
const original = process.argv[2] && path.resolve(process.argv[2]);

function compile(files) {
    const input = { language: "Solidity", sources: Object.fromEntries(Object.entries(files).map(([k, f]) => [k, { content: fs.readFileSync(f, "utf8") }])),
        settings: { viaIR: true, optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } } };
    const out = JSON.parse(solc.compile(JSON.stringify(input)));
    const errors = (out.errors || []).filter(e => e.severity === "error");
    if (errors.length) throw new Error(errors.map(e => e.formattedMessage).join("\n"));
    return Object.assign({}, ...Object.values(out.contracts));
}
const NAME = "GeometricMedianFraudProofRegistry", BOND = ethers.parseEther("0.01"), DAY = 86400;
const ok = [[1n, 0n], [[0n, 0n], [0n, 0n]], [0n, 0n]], bad = [[0n, 0n], [[0n, 0n], [0n, 0n]], [0n, 0n]];
const roots = n => Array.from({ length: n }, (_, i) => BigInt(i + 1));
const wait = async s => { await network.provider.send("evm_increaseTime", [s]); await network.provider.send("evm_mine"); };
const gas = async tx => (await (await tx).wait()).gasUsed;
const rejected = async fn => { try { await (await fn()).wait(); return false; } catch { return true; } };

async function deploy(file) {
    const c = compile({ "r.sol": file, "m.sol": path.join(ROOT, "contracts/mocks/MockGeometricMedianVerifiers.sol") });
    const [owner] = await ethers.getSigners();
    const make = async (n, ...a) => { const k = await new ethers.ContractFactory(c[n].abi, c[n].evm.bytecode.object, owner).deploy(...a); await k.waitForDeployment(); return k; };
    const v = [];
    for (const n of ["MockVerifier4", "MockVerifier7", "MockVerifier5", "MockVerifier7"]) v.push(await (await make(n)).getAddress());
    const r = await make(NAME, ...v);
    r.propose = (who, over = {}) => r.connect(who).proposeTranscript(roots(11), roots(10), roots(10), 7n, ethers.id("da"), { value: BOND, ...over });
    r.dispute = (who, id, coordinate = 0) => r.connect(who).challenge(id, 3, 0, 0, 0, coordinate, { value: BOND });
    return r;
}

(async () => {
    await network.provider.send("evm_setAutomine", [true]); await network.provider.send("evm_setIntervalMining", [0]);
    const [, proposer, honest, other] = await ethers.getSigners();
    const results = []; const check = (name, pass) => { results.push(pass); console.log(`${pass ? "PASS" : "FAIL"}  ${name}`); };

    if (original) {
        const r = await deploy(path.join(original, "contracts", NAME + ".sol"));
        await r.propose(proposer); await r.dispute(proposer, 0);
        const blocked = await rejected(() => r.dispute(honest, 0));
        await wait(DAY - 60); await r.connect(proposer).resolve(0, ...ok);
        await wait(120);
        const late = await rejected(() => r.dispute(honest, 0));
        await r.finalize(0); const s = await r.proposalSummary(0);
        check("original registry: self-challenge blocks the honest challenger and the proposal finalizes", blocked && late && s.status === 3n);
    }

    let r = await deploy(path.join(ROOT, "contracts", NAME + ".sol"));
    await r.propose(proposer); await r.dispute(proposer, 0); await r.dispute(honest, 0, 5);
    await r.connect(proposer).resolve(0, 0, ...ok); await wait(DAY + 1);
    check("revised registry: an open honest challenge prevents finalization", await rejected(() => r.finalize(0)));
    await r.claimResponseTimeout(0, 1);
    check("revised registry: the unanswered challenge cancels the proposal", (await r.proposalSummary(0)).status === 3n && await r.credits(honest.address) === 2n * BOND);
    await r.connect(proposer).withdraw(); await r.connect(honest).withdraw();
    check("bonds are conserved", await ethers.provider.getBalance(await r.getAddress()) === 0n);

    await r.propose(proposer); await wait(DAY + 1);
    check("a challenge after the window is rejected", await rejected(() => r.dispute(honest, 1)));
    await r.finalize(1); check("an unchallenged proposal finalizes", (await r.proposalSummary(1)).status === 2n);

    await r.propose(proposer); await r.dispute(honest, 2); await r.dispute(other, 2, 9);
    await r.connect(proposer).resolve(2, 0, ...bad);
    check("an invalid proof cancels the proposal", (await r.proposalSummary(2)).status === 3n);
    await r.refundChallenge(2, 1);
    check("a second refund is rejected", await rejected(() => r.refundChallenge(2, 1)));
    check("another party cannot answer for the proposer", await (async () => { await r.propose(proposer); await r.dispute(honest, 3); return rejected(() => r.connect(other).resolve(3, 0, ...ok)); })());
    await r.connect(proposer).resolve(3, 0, ...ok);
    check("a challenge cannot be answered twice", await rejected(() => r.connect(proposer).resolve(3, 0, ...ok)));

    const table = [];
    for (const k of [1, 2, 4, 8, 16, 32]) {
        await r.propose(proposer); const id = await r.proposalCount() - 1n; let c = 0n, a = 0n, cMax = 0n, aMax = 0n;
        for (let i = 0; i < k; i++) { const g = await gas(r.dispute(honest, id, i)); c += g; if (g > cMax) cMax = g; }
        for (let i = 0; i < k; i++) { const g = await gas(r.connect(proposer).resolve(id, i, ...ok)); a += g; if (g > aMax) aMax = g; }
        await wait(DAY + 1); const f = await gas(r.finalize(id));
        table.push({ concurrent: k, challengeMean: Number(c) / k, challengeMax: Number(cMax), answerMean: Number(a) / k, answerMax: Number(aMax), finalize: Number(f) });
    }
    console.table(table);
    const lifecycle = async (r, revised) => { const id = await r.proposalCount(), g = { propose: Number(await gas(r.propose(proposer))) }; g.challenge = Number(await gas(r.dispute(honest, id)));
        g.resolve = Number(await gas(revised ? r.connect(proposer).resolve(id, 0, ...ok) : r.connect(proposer).resolve(id, ...ok))); await wait(DAY + 1); g.finalize = Number(await gas(r.finalize(id))); return g; };
    const compare = { revised: await lifecycle(await deploy(path.join(ROOT, "contracts", NAME + ".sol")), true) };
    if (original) compare.original = await lifecycle(await deploy(path.join(original, "contracts", NAME + ".sol")), false);
    console.table(compare);
    const out = path.join(ROOT, "revision-results"); fs.mkdirSync(out, { recursive: true });
    fs.writeFileSync(path.join(out, "registry_gas.json"), JSON.stringify(table, null, 1));
    console.log(`${results.filter(Boolean).length}/${results.length} checks passed`); process.exit(results.every(Boolean) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
