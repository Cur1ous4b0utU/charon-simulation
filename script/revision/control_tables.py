#!/usr/bin/env python3
import json, zlib
from pathlib import Path
import numpy as np
R = Path(__file__).resolve().parents[2] / "revision-results"
rows = [json.loads(l) for l in open(R / "control_cells.jsonl")]
for l in open(R / "matched_cells.jsonl"):
    r = json.loads(l)
    if r["policy"] == "charon": rows.append({**r, "policy": "charon_main", "scenario": "clean"})
W = sorted({r["seed"] for r in rows}); M = {}
for r in rows: M.setdefault((r["scenario"], r["policy"]), {}).setdefault(r.get("actor", 0), {}).setdefault(r["seed"], []).append(r)
def mat(k, f): return np.array([[np.mean([x[f] for x in a[w]]) for w in W] for _, a in sorted(M[k].items())])
def ci(d, label, reps=20000):
    g = np.random.default_rng(zlib.crc32(label.encode())); n, m = d.shape
    e = np.einsum("ri,ij,rj->r", g.multinomial(n, [1/n]*n, reps)/n, d, g.multinomial(m, [1/m]*m, reps)/m)
    return [float(d.mean()), *map(float, np.quantile(e, [.025, .975]))]
out = {"means": {}, "charonMinus": {}}
F = ["constrainedUtility", "failureRate", "unservedRate", "meanE2eMs", "p95E2eMs", "meanCostGwei", "relaySwitchRate", "meanL1Move"]
for k in M: out["means"]["|".join(k)] = {f: float(mat(k, f).mean()) for f in F if f in next(iter(next(iter(M[k].values())).values()))[0]}
def add(s, a, b): out["charonMinus"][f"{s}|{a}|{b}"] = ci(mat((s, a), "constrainedUtility") - mat((s, b), "constrainedUtility"), s + a + b)
for s in sorted({k[0] for k in M}):
    for p in sorted({k[1] for k in M if k[0] == s and not k[1].startswith("charon")}): add(s, "charon_d4_b12-38", p)
for p in ("refined_static", "acheron_equal", "acheron_security", "acheron_cost", "fitted_bounded", "acheron_fitted"): add("clean", "charon_main", p)
json.dump(out, open(R / "control_intervals.json", "w"), indent=1)
for k, v in out["means"].items(): print(k.ljust(34), " ".join(f"{x:.4f}" for x in v.values()))
for k, v in out["charonMinus"].items(): print(k.ljust(52), " ".join(f"{x:+.4f}" for x in v))
