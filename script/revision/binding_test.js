"use strict";
const fs = require("fs"), path = require("path"), solc = require("solc"), seedrandom = require("seedrandom");
process.env.BASE_SEPOLIA_RPC_URL ||= "http://127.0.0.1:1";
const ROOT = path.resolve(__dirname, "../.."), DIR = path.resolve(process.argv[2] || path.join(ROOT, "contracts")), REPEATS = 20;
process.chdir(ROOT);
const { ethers, network } = require("hardhat"), H = s => ethers.id(s), ZERO = ethers.ZeroHash, S = 1_000_000_000n, AVAILABLE = ethers.parseEther("0.001");
const compile = () => {
    const names = ["IntrinsicFourCandidateRouterV1", "IntrinsicFourTrustRegistryV1", "IntrinsicFourTrustVerifierV1"];
    const input = { language: "Solidity", sources: Object.fromEntries(names.map(n => [`${n}.sol`, { content: fs.readFileSync(path.join(DIR, `${n}.sol`), "utf8") }])),
        settings: { viaIR: true, optimizer: { enabled: true, runs: 200 }, outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } } };
    const out = JSON.parse(solc.compile(JSON.stringify(input))), bad = (out.errors || []).filter(e => e.severity === "error");
    if (bad.length) throw new Error(bad.map(e => e.formattedMessage).join("\n")); return Object.assign({}, ...Object.values(out.contracts));
};
const attempt = async fn => { try { const tx = await fn(); await tx.wait(); return true; } catch (e) { if (!/revert/i.test(e.message)) throw e; return false; } };

(async () => {
    await network.provider.send("evm_setAutomine", [true]); await network.provider.send("evm_setIntervalMining", [0]);
    const [owner, proposer, watcher, outsider] = await ethers.getSigners(), c = compile(), rng = seedrandom("binding-faults");
    const make = async (n, ...a) => { const k = await new ethers.ContractFactory(c[n].abi, c[n].evm.bytecode.object, owner).deploy(...a); await k.waitForDeployment(); return k; };
    const verifier = await make("IntrinsicFourTrustVerifierV1"), registry = await make("IntrinsicFourTrustRegistryV1", await verifier.getAddress(), AVAILABLE, AVAILABLE, 20, 5);
    const router = await make("IntrinsicFourCandidateRouterV1", await registry.getAddress()), adapters = [await make("IntrinsicFourRelayAdapterMockV1"), await make("IntrinsicFourRelayAdapterMockV1")];
    const model = H("model"), root = H("neurons"), modelBinding = await verifier.modelBindingHash(model, root); await (await registry.authorizeModel(model, root, modelBinding)).wait();
    const ids = [H("adapter-0"), H("adapter-1")]; for (const i of [0, 1]) await (await router.authorizeAdapter(ids[i], await adapters[i].getAddress())).wait();
    let nonce = 0; const u = (a, b) => a + Math.floor(rng() * (b - a + 1));

    async function snapshot(tag) {
        const candidates = Array.from({ length: 4 }, (_, i) => ({ relayId: H(`relay-${i}`), adapterId: ids[i % 2], securityBps: u(6000, 9900), latencyMs: u(100, 1500), costGwei: u(10, 150),
            loadBps: u(500, 9000), reliabilityBps: u(8000, 9990), metricEpoch: 1, eligible: true }));
        const s = { substrateAdapterId: ids[0], version: 1, sourceChainId: 1, destinationChainId: 2, validFrom: 1, validUntil: 100, maximumStaleness: 10, authorized: true }, id = H(`snapshot-${tag}`);
        s.root = await router.computeSnapshotRoot(await router.candidateRecordRoot(candidates), s.substrateAdapterId, 1, 1, 2, 1, 100, 10); await (await router.authorizeSnapshot(id, s)).wait();
        return { id, candidates, root: s.root };
    }
    async function epoch(snap, forge) {
        const current = [20n * S, 20n * S, 20n * S, 20n * S, 20n * S], raw = Array.from({ length: 4 }, () => BigInt(u(-800_000_000, 800_000_000)));
        const mapped = [...await verifier.liftIntrinsic(raw)], honest = [...await verifier.projectWeights(current, mapped)], projected = forge || honest, v = a => router.vectorHash(a);
        const [hold] = await router.bestScore(snap.id, snap.candidates, current, 1), [proposed] = await router.bestScore(snap.id, snap.candidates, projected, 1), accepted = proposed >= hold - 1_000_000_000n;
        const x = { canonicalModelCommitment: model, modelBindingHash: modelBinding, canonicalInferenceHash: ZERO, contextualInferenceHash: ZERO, contextNonce: H(`n${nonce++}`), observationHash: H("o"),
            layerOutputHashes: [H("a"), H("b"), H("c")], rawActionHash: await v(raw), centeredActionHash: await v(mapped), currentWeightHash: await v(current), projectedWeightHash: await v(projected),
            acceptedWeightHash: await v(accepted ? projected : current), holdExpectedScore: hold, proposedExpectedScore: proposed, maximumDegradation: 1_000_000_000n, accepted, candidateSnapshotRoot: snap.root,
            routeEpoch: 1, dataArtifactHash: H("d"), dataChunkRoot: H("e"), dataChunkCount: 1, dataByteLength: 100 };
        const seal = async y => { y.canonicalInferenceHash = await registry.computeCanonicalInferenceHash(y); y.contextualInferenceHash = await registry.computeContextualInferenceHash(y.canonicalInferenceHash, y.contextNonce); return y; };
        await seal(x); return { input: x, current, raw, mapped, projected, chosen: accepted ? projected : current };
    }
    const propose = async e => { const tx = await registry.connect(proposer).propose(e.input, { value: AVAILABLE }), r = await tx.wait(); return r.logs[0].topics[1]; };
    const finalize = async id => { await network.provider.send("hardhat_mine", ["0x20"]); await (await registry.finalize(id)).wait(); };
    const best = async (snap, w) => snap.candidates[Number((await router.bestScore(snap.id, snap.candidates, w, 1))[1])];
    async function select(id, snap, e, pick) { const r = pick || await best(snap, e.chosen); const args = [id, snap.id, snap.candidates, e.current, e.projected, r.relayId, r.adapterId];
        const hash = await router.connect(proposer).selectRoute.staticCall(...args); await (await router.connect(proposer).selectRoute(...args)).wait(); return { hash, adapter: adapters[ids.indexOf(r.adapterId)], relay: r }; }
    const sendRoute = async route => { const r = await (await router.connect(proposer).dispatch(route.hash, H("payload"))).wait(); return r.logs[0].topics[2]; };

    const accepted = {}, count = (k, v) => { (accepted[k] ??= []).push(v); };
    for (let n = 0; n < REPEATS; n++) {
        const A = await snapshot(`A${n}`), B = await snapshot(`B${n}`), e = await epoch(A);
        const mixed = structuredClone(e.input); mixed.acceptedWeightHash = H(`w${n}`); mixed.rawActionHash = H(`r${n}`); mixed.candidateSnapshotRoot = B.root;
        count("combined substitution before proposal", await attempt(() => registry.connect(proposer).propose(mixed, { value: AVAILABLE })));
        const id = await propose(e); await finalize(id);
        const other = await epoch(B), pick = await best(A, e.chosen), wrong = A.candidates.find(x => x.relayId !== pick.relayId);
        const attemptSelect = (snap, cur, proj, r) => attempt(() => router.connect(proposer).selectRoute(id, snap.id, snap.candidates, cur, proj, r.relayId, r.adapterId));
        count("combined substitution at selection", await attemptSelect(B, e.current, other.projected, B.candidates[0]));
        count("weights of one epoch with snapshot of another", await attemptSelect(B, e.current, e.projected, await best(B, e.projected)));
        count("relay other than the ranked one", await attemptSelect(A, e.current, e.projected, wrong));
        const route = await select(id, A, e), address = await route.adapter.getAddress(), wrongAdapter = await adapters.find(a => a !== route.adapter).getAddress();
        count("dispatch by another caller", await attempt(() => router.connect(outsider).dispatch(route.hash, H("payload"))));
        const message = await sendRoute(route), as = async (addr, fn) => { await network.provider.send("hardhat_impersonateAccount", [addr]); await network.provider.send("hardhat_setBalance", [addr, "0x56BC75E2D63100000"]); const s = await ethers.getSigner(addr); const r = await attempt(() => fn(router.connect(s))); await network.provider.send("hardhat_stopImpersonatingAccount", [addr]); return r; };
        count("confirmation from the adapter of another relay", await as(wrongAdapter, r => r.confirmSource(route.hash, message, H("x"))));
        count("destination evidence from an outsider", await attempt(() => router.connect(outsider).confirmDestinationExecution(route.hash, message, H("x"))));
        count("destination evidence before source confirmation", await as(address, r => r.confirmDestinationExecution(route.hash, message, H("x"))));
        count("destination evidence for another message", await (async () => { await as(address, r => r.confirmSource(route.hash, message, H("s"))); return as(address, r => r.confirmDestinationExecution(route.hash, H(`m${n}`), H("x"))); })());
        count("CONTROL honest route completes", await as(address, r => r.confirmDestinationExecution(route.hash, message, H("d"))) && await as(address, r => r.confirmDestinationFinality(route.hash, message, H("f"))));
        const e2 = await epoch(A), id2 = await propose(e2); await finalize(id2); const r2 = await select(id2, A, e2), m2 = await sendRoute(r2), a2 = await r2.adapter.getAddress();
        count("OUTSIDE fabricated receipt from the authorized adapter itself", await as(a2, r => r.confirmSource(r2.hash, m2, H("fake"))) && await as(a2, r => r.confirmDestinationExecution(r2.hash, m2, H("fake"))));
        const forged = [38n * S, 12n * S, 12n * S, 12n * S, 26n * S], bad = await epoch(A, forged), id3 = await propose(bad);
        const opening = x => ({ currentWeights: x.current, intrinsicAction: x.raw, mappedAction: x.mapped, projectedWeights: x.projected, acceptedWeights: x.chosen });
        await (await registry.connect(watcher).challengePolicy(id3, opening(bad), { value: AVAILABLE })).wait();
        count("collusive weights, challenged", (await registry.getProposal(id3)).status !== 2n);
        const id4 = await propose(await epoch(A, forged)); await finalize(id4);
        count("OUTSIDE collusive weights, nobody challenges", (await registry.getProposal(id4)).status === 3n);
        const good = await epoch(A), id5 = await propose(good); await attempt(() => registry.connect(watcher).challengePolicy(id5, opening(good), { value: AVAILABLE }));
        count("CONTROL honest proposal survives a policy challenge", (await registry.getProposal(id5)).status === 1n);
        const junk = opening(good); junk.intrinsicAction = [1n, 2n, 3n, 4n]; await attempt(() => registry.connect(outsider).challengePolicy(id5, junk, { value: AVAILABLE }));
        count("honest proposal cancelled by a made-up opening", (await registry.getProposal(id5)).status !== 1n);
    }
    const table = Object.entries(accepted).map(([test, v]) => ({ test, accepted: v.filter(Boolean).length, of: v.length })); console.table(table);
    const wrong = table.filter(r => /^(CONTROL|OUTSIDE)/.test(r.test) ? r.accepted !== r.of : r.accepted !== 0); console.log(wrong.length ? "UNEXPECTED: " + JSON.stringify(wrong) : "all as expected");
    if (!process.argv[2]) { fs.mkdirSync(path.join(ROOT, "revision-results"), { recursive: true }); fs.writeFileSync(path.join(ROOT, "revision-results", "binding_faults.json"), JSON.stringify(table, null, 1)); }
    process.exit(wrong.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
