#!/usr/bin/env python3
import csv, json, sys, zlib
from pathlib import Path
import numpy as np
E = Path(sys.argv[1]); out = Path(__file__).resolve().parents[2] / "revision-results"
def matrix(rows):
    A, W = sorted({r[0] for r in rows}), sorted({r[1] for r in rows}); m = [[[] for _ in W] for _ in A]
    for a, w, v in rows: m[A.index(a)][W.index(w)].append(v)
    assert len({len(c) for r in m for c in r}) == 1
    return np.array([[np.mean(c) for c in r] for r in m])
def ci(d, label, reps=20000):
    g = np.random.default_rng(zlib.crc32(label.encode())); n, m = d.shape
    e = np.einsum("ri,ij,rj->r", g.multinomial(n, [1/n]*n, reps)/n, d, g.multinomial(m, [1/m]*m, reps)/m)
    q = lambda *p: [float(x) for x in np.quantile(e, p)]
    return {"difference": float(d.mean()), "ci95": q(.025, .975), "ci9833": q(.05/6, 1-.05/6), "standardError": float(e.std())}
rows = {"rfa": [], "gate": []}; u = {"charon": [], "learned": []}; n = 0
for l in open(E / "review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/cell-checkpoint.jsonl"):
    r = json.loads(l)
    if not r["key"].startswith("policies|"): continue
    n += 1; c, f = r["charon"]["constrainedUtility"], r["learned"]["constrainedUtility"]; k = (r["actor_seed"], r["workload_seed"])
    rows["rfa"].append((*k, c - f)); rows["gate"].append((*k, c - r["noGate"]["constrainedUtility"])); u["charon"].append(c); u["learned"].append(f)
pilot = [(int(r["actor_pair"]), int(r["environment_seed"]), float(r["delta"])) for r in csv.DictReader(open(E / "review-intrinsic-four/intrinsic-four-action-comparison-pilot-01/paired-deltas.csv"))]
rep = {"cells": n, "means": {k: float(np.mean(v)) for k, v in u.items()}, "charonMinusRfa": ci(matrix(rows["rfa"]), "rfa"), "holdRule": ci(matrix(rows["gate"]), "gate"), "pilotFourMinusFive": ci(matrix(pilot), "pilot")}
json.dump(rep, open(out / "late_intervals.json", "w"), indent=1); print(json.dumps(rep, indent=1))
