"use strict";
const fs = require("fs"), path = require("path"), ROOT = path.resolve(__dirname, "../.."), at = (...p) => path.join(ROOT, ...p), read = f => JSON.parse(fs.readFileSync(f, "utf8"));
const T = require("../lib/external-trace-replay"), { SACResidualAgentV28 } = require("../SACResidualAgentV28"), { residualActionToUpdate } = require("../lib/v28-cumulative-sac-environment"), { loadProtocolConfig } = require("../lib/protocol-config");
const C = [1, 2].reduce((c, r) => { const o = read(at("configs", `review-phase7-external-trace-replay-r${r + 1}.json`)); for (const k in o) c[k] = o[k] && typeof o[k] === "object" && !Array.isArray(o[k]) ? { ...c[k], ...o[k] } : o[k]; return c; }, read(at("configs/review-phase7-external-trace-replay-v1.json")));
const I = loadProtocolConfig(at(C.sourceIntrinsicFourProtocol), ROOT), P = ["hyperlane", "layerzero"], O = C.traceObjective, W0 = C.policies.strongestStatic.weights;
const records = fs.readFileSync(at("evidence", C.outputDefaults.folder ?? "review-phase7-external-trace-replay", "public-provider-traces-20260801-20260805-v1/canonical-records.jsonl"), "utf8").trim().split("\n").map(JSON.parse);
const buckets = T.aggregateBuckets(records, C), fit = T.fitCalibration(buckets, C), byKey = new Map(buckets.map(r => [`${r.path_id}|${r.bucket_start_utc}|${r.provider_id}`, r])), epochs = [];
for (const { id } of C.acquisition.paths) { const ewma = {};
    for (const t of [...new Set(buckets.filter(r => r.path_id === id).map(r => r.bucket_start_utc))].sort()) { const now = P.map(p => byKey.get(`${id}|${t}|${p}`)).filter(Boolean);
        if (t >= C.acquisition.calibrationEndUtc && t < C.acquisition.windowEndUtc && now.length === 2 && P.every(p => ewma[p])) epochs.push({ id, t, now, prior: { ...ewma } });
        for (const r of now) ewma[r.provider_id] = T.updateEwma(ewma[r.provider_id], r, C.alignment.ewmaAlpha); } }
epochs.sort((a, b) => a.t.localeCompare(b.t) || a.id.localeCompare(b.id));
const actors = C.sourceIntrinsicFourActorSeeds.map(seed => { const m = read(at(C.sourceIntrinsicFourTrainingDirectory, `algorithm-seed-${seed}/frozen-actor.json`)), h = m.actorArchitecture.slice(1, -1);
    const a = new SACResidualAgentV28({ seed: `PHASE7:${seed}`, stateSize: I.environment.stateDimension, actionDimension: 4, actorHiddenUnits: h, criticHiddenUnits: h, batchSize: 8, replayCapacity: 64, warmupTransitions: 8, targetEntropy: -4, logStdMin: I.training.logStdBounds[0], logStdMax: I.training.logStdBounds[1] });
    a.restoreActorParameters(Float64Array.from(m.flatActor), m.actorShapes); return a; });
const score = (row, path, p, cost, security) => { const s = T.scoreTelemetry(row, fit, path, p === "layerzero" ? security : O.securityScore); if (p === "layerzero") { s.cost = cost; s.costBadness = 1 - cost; } return s; };
function replay(policy, actor, cost, security) { let w = [...W0]; const rows = [];
    epochs.forEach((e, i) => { const c = P.map(p => ({ provider_id: p, predicted_score: score(e.prior[p], e.id, p, cost, security), real: score(e.now.find(r => r.provider_id === p), e.id, p, cost, security) })), pick = v => T.selectCandidate(c, v, O);
        if (policy === "charon") { const next = residualActionToUpdate(w, actor.act(T.buildActorState(c, w, i, epochs.length, O), { deterministic: true }).residualAction, I).proposedWeights; if (pick(next).predicted_utility - pick(w).predicted_utility >= C.policies.charon.empiricalGateEpsilon) w = next; }
        if (policy === "search") w = T.pairwiseTransferOptimize(w, c, C).weights;
        const maut = c.map(x => O.attributes.reduce((s, a, k) => s + w[k] / 100 * x.predicted_score[a], 0)), real = c.map(x => T.realizedReportingUtility(x.real, C)), chosen = P.indexOf(pick(w).provider_id);
        rows.push({ epoch: i, chosen, margin: Math.abs(maut[0] - maut[1]), utility: real[chosen], regret: Math.max(...real) - real[chosen] }); }); return rows; }
const out = [];
for (const [cost, security] of [[0.5, 0.5], [0, 0.5], [0.25, 0.5], [0.75, 0.5], [1, 0.5], [0.5, 0], [0.5, 0.25], [0.5, 0.75], [0.5, 1], [1, 1]]) {
    const all = { static: replay("static", null, cost, security), search: replay("search", null, cost, security), charon: actors.flatMap(a => replay("charon", a, cost, security)) };
    const stat = Object.fromEntries(Object.entries(all).map(([k, r]) => [k, { hyperlaneShare: T.mean(r.map(x => 1 - x.chosen)), medianMargin: T.median(r.map(x => x.margin)), below002: T.mean(r.map(x => +(x.margin < 0.02))), utility: T.mean(r.map(x => x.utility)), regret: T.mean(r.map(x => x.regret)) }]));
    out.push({ layerZeroCostScore: cost, layerZeroSecurityScore: security, epochs: epochs.length, charonDiffersFromStatic: T.mean(all.charon.map(x => +(x.chosen !== all.static[x.epoch].chosen))), charonMinusStatic: stat.charon.utility - stat.static.utility, ...stat }); }
fs.writeFileSync(at("revision-results/trace_sensitivity.json"), JSON.stringify(out, null, 1));
console.table(out.map(r => ({ cost: r.layerZeroCostScore, sec: r.layerZeroSecurityScore, n: r.epochs, HLstatic: r.static.hyperlaneShare.toFixed(3), HLcharon: r.charon.hyperlaneShare.toFixed(3), HLsearch: r.search.hyperlaneShare.toFixed(3), mStat: r.static.medianMargin.toFixed(3), mCh: r.charon.medianMargin.toFixed(3), mSe: r.search.medianMargin.toFixed(3), differ: r.charonDiffersFromStatic.toFixed(3), gain: r.charonMinusStatic.toFixed(4), u: r.charon.utility.toFixed(3), regret: r.charon.regret.toFixed(4) })));
