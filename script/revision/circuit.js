"use strict";
const fs = require("fs"), path = require("path"), cp = require("child_process"), solc = require("solc");
process.env.BASE_SEPOLIA_RPC_URL ||= "http://127.0.0.1:1";
const ROOT = path.resolve(__dirname, "../.."), OUT = path.join(ROOT, "revision-results"), BUILD = path.join(ROOT, "build", "revision-inverse");
process.chdir(ROOT);
const snarkjs = require("snarkjs"), lib = require("../lib/geometric-median-fraud-proof");
const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];

async function witness(domain, state, weight, worker = 3, iteration = 2) {
    const { hash } = await lib.poseidonContext(), D = lib.DOMAINS, d = BigInt(domain), it = BigInt(iteration), n = lib.NUM_BLOCKS;
    const leaves = Array.from({ length: 4096 }, (_, i) => i <= n ? hash([D.distanceTrace, d, it, BigInt(worker), BigInt(i), state * BigInt(i) / BigInt(n)]) : 0n);
    const trace = lib.buildMerkleTree(leaves, 12, hash), w32 = f => Array.from({ length: 32 }, (_, i) => f(BigInt(i)));
    const dist = lib.buildMerkleTree(w32(i => hash([D.distanceRoot, d, it, i, i === BigInt(worker) ? trace.root : 5n])), 5, hash), inv = lib.buildMerkleTree(w32(i => hash([D.inverseWeight, d, it, i, i === BigInt(worker) ? weight : 7n])), 5, hash);
    const p = (t, i) => lib.merklePath(t, i).elements.map(String);
    return { proofDomain: String(d), distanceTraceRootsRoot: String(dist.root), inverseWeightRoot: String(inv.root), iteration, challengedWorker: worker, distanceSquared: String(state),
        distance: String(lib.integerSqrt(state)), inverseWeight: String(weight), finalAccumulatorPath: p(trace, n), distanceTraceRoot: String(trace.root), distanceTraceRootPath: p(dist, worker), inverseWeightPath: p(inv, worker) };
}
async function potFile(power) {
    const f = path.join(BUILD, `pot${power}.ptau`); if (fs.existsSync(f)) return f;
    const curve = await snarkjs.curves.getCurveFromName("bn128"), a = f + ".0", b = f + ".1";
    await snarkjs.powersOfTau.newAccumulator(curve, power, a); await snarkjs.powersOfTau.beacon(a, b, "local test key", "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20", 10); await snarkjs.powersOfTau.preparePhase2(b, f + ".tmp");
    fs.renameSync(f + ".tmp", f); return f;
}
async function gas(zkey, prove) {
    const { ethers, network } = require("hardhat"); await network.provider.send("evm_setAutomine", [true]); await network.provider.send("evm_setIntervalMining", [0]);
    const template = { groth16: fs.readFileSync(path.join(ROOT, "node_modules/snarkjs/templates/verifier_groth16.sol.ejs"), "utf8") }, read = f => ({ content: fs.readFileSync(path.join(ROOT, "contracts", f), "utf8") });
    const input = { language: "Solidity", sources: { "v.sol": { content: await snarkjs.zKey.exportSolidityVerifier(zkey, template) }, "r.sol": read("GeometricMedianFraudProofRegistry.sol"), "m.sol": read("mocks/MockGeometricMedianVerifiers.sol") },
        settings: { viaIR: true, optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } } };
    const c = Object.assign({}, ...Object.values(JSON.parse(solc.compile(JSON.stringify(input))).contracts)), [owner, proposer, challenger] = await ethers.getSigners();
    const make = async (n, ...a) => { const k = await new ethers.ContractFactory(c[n].abi, c[n].evm.bytecode.object, owner).deploy(...a); await k.waitForDeployment(); return k; };
    const v = await make("Groth16Verifier"), four = await (await make("MockVerifier4")).getAddress(), seven = await (await make("MockVerifier7")).getAddress(), r = await make("GeometricMedianFraudProofRegistry", four, seven, await v.getAddress(), seven);
    const BOND = ethers.parseEther("0.01"), used = async t => Number((await (await t).wait()).gasUsed), distance = 0n, weight = lib.WEIGHT_SCALE / lib.DISTANCE_FLOOR;
    const proof = await prove(await witness(await r.proofDomainFor(proposer.address, 0), distance, weight)), s = proof.publicSignals.map(BigInt), roots = (n, at, x) => Array.from({ length: n }, (_, i) => i === at ? x : 9n);
    const call = JSON.parse(`[${await snarkjs.groth16.exportSolidityCallData(proof.proof, proof.publicSignals)}]`);
    await (await r.connect(proposer).proposeTranscript(roots(11), roots(10, 2, s[1]), roots(10, 2, s[2]), 9n, ethers.id("da"), { value: BOND })).wait();
    const kindInverse = 2, open = await used(r.connect(challenger).challenge(0, kindInverse, 2, 3, 0, 0, { value: BOND })), answer = await used(r.connect(proposer).resolve(0, 0, call[0], call[1], call[2]));
    return { verifierCallGas: Number(await v.verifyProof.estimateGas(...call)), challengeGas: open, resolveGas: answer, disputeGas: open + answer, honestAnswerAccepted: await r.openChallenges(0) === 0n && (await r.challengeSummary(0, 0)).status === 2n };
}
async function main() {
    fs.mkdirSync(BUILD, { recursive: true }); fs.mkdirSync(OUT, { recursive: true });
    if (process.argv.includes("--check")) { const w = await witness(11n, 10n ** 18n, lib.WEIGHT_SCALE / 10n ** 9n); console.log("witness ready", Object.keys(w).length, "inputs"); await potFile(8); console.log("key material ready"); process.exit(0); }
    const v = cp.spawnSync("circom", ["--version"], { encoding: "utf8", shell: process.platform === "win32" });
    if (v.status !== 0) { console.log("KHONG TIM THAY circom - bo qua buoc nay, bao lai cho Dung"); process.exit(3); }
    const c = cp.spawnSync("circom", ["circuits/geometric_median_inverse.circom", "--r1cs", "--wasm", "-l", "node_modules", "-o", "build/revision-inverse"], { encoding: "utf8", shell: process.platform === "win32" });
    if (c.status !== 0) throw new Error(c.stdout + c.stderr); console.log(c.stdout);
    const base = path.join(BUILD, "geometric_median_inverse"), info = await snarkjs.r1cs.info(base + ".r1cs"), power = Math.ceil(Math.log2(Number(info.nConstraints) + Number(info.nPubInputs) + Number(info.nOutputs) + 1));
    const zkey0 = path.join(BUILD, "k0.zkey"), zkey = path.join(BUILD, "k.zkey"), wasm = path.join(BUILD, "geometric_median_inverse_js", "geometric_median_inverse.wasm");
    await snarkjs.zKey.newZKey(base + ".r1cs", await potFile(power), zkey0); await snarkjs.zKey.beacon(zkey0, zkey, "local test key", "0a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20212223242526272829", 10);
    const vk = await snarkjs.zKey.exportVerificationKey(zkey), prove = w => snarkjs.groth16.fullProve(w, wasm, zkey), F = lib.DISTANCE_FLOOR, W = lib.WEIGHT_SCALE;
    const cases = [["far worker", 10n ** 18n + 7n, W / 10n ** 9n, true], ["at the floor", F * F, W / F, true], ["just above the floor", (F + 1n) ** 2n, W / (F + 1n), true], ["just below the floor", F * F - 1n, W / F, true], ["on the iterate", 0n, W / F, true],
        ["on the iterate, old weight", 0n, W, false], ["below the floor, old weight", 10n ** 14n, W / 10n ** 7n, false], ["far worker, weight plus one", 10n ** 18n, W / 10n ** 9n + 1n, false]], checks = [];
    for (const [name, state, weight, valid] of cases) { let ok = false; try { const p = await prove(await witness(11n, state, weight)); ok = await snarkjs.groth16.verify(vk, p.publicSignals, p.proof); } catch { ok = false; } checks.push({ name, valid, proved: ok, pass: ok === valid }); }
    console.table(checks); const w = await witness(11n, 10n ** 18n, W / 10n ** 9n), times = []; for (let i = 0; i < 11; i++) { const t = Date.now(); await prove(w); if (i) times.push(Date.now() - t); }
    const result = { circom: v.stdout.trim(), constraints: Number(info.nConstraints), proveMsMedian: med(times), provingKeyMiB: fs.statSync(zkey).size / 2 ** 20, verificationKeyKiB: JSON.stringify(vk, null, 1).length / 1024, checks, gas: await gas(zkey, prove) };
    fs.writeFileSync(path.join(OUT, "circuit.json"), JSON.stringify(result, null, 1)); console.log(result); process.exit(checks.every(x => x.pass) && result.gas.honestAnswerAccepted ? 0 : 1);
}
main().catch(e => { console.error(e); process.exit(1); });
