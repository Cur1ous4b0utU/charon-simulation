import csv, json, sys
from pathlib import Path
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
EV, OUT = Path(sys.argv[1]), ROOT / "revision-results"
SEEDS, REPS = 20261227, 20000
num = lambda f: [{k: (float(v) if k not in TEXT else v) for k, v in r.items() if v != ""} for r in csv.DictReader(open(f))]
TEXT = {"condition", "role", "defense", "attack", "timing", "noniid", "relay_profile", "schedule_family"}


def cube(rows, field):
    a, w = (sorted({r[k] for r in rows}) for k in ("training_seed", "evaluation_seed"))
    return np.array([[np.mean([r[field] for r in rows if r["training_seed"] == x and r["evaluation_seed"] == y]) for y in w] for x in a])


def crossed(m):
    rng = np.random.default_rng(SEEDS)
    i, j = rng.integers(m.shape[0], size=(REPS, m.shape[0])), rng.integers(m.shape[1], size=(REPS, m.shape[1]))
    b = np.array([m[np.ix_(p, q)].mean() for p, q in zip(i, j)])
    return dict(mean=float(m.mean()), lower=float(np.quantile(b, .025)), upper=float(np.quantile(b, .975)))


main = {f.parent.name.removeprefix("floor-"): num(f) for f in sorted((EV / "review-frl-persistent-closure-evaluation").glob("floor-*/paired-held-evaluation.csv"))}
side = num(EV / "review-a5-projection-boundary-persistent-evaluation/floor/paired-held-evaluation.csv")
F = {"utility": "constrained_utility_delta", "relay": "relay_selection_disagreement"}
result = {"sweep": [], "projection": []}
for name, rows in main.items():
    if name.endswith("clean"): continue
    result["sweep"].append({"attack": rows[0]["attack"], "byzantine": int(rows[0]["byzantine_workers"]), "cells": len(rows), **{k: crossed(cube(rows, f)) for k, f in F.items()}})
clean = {d: cube(main[f"{d}__clean"], "clean_constrained_utility") for d in ("weiszfeld_10", "fedavg")}
result["cleanWeiszfeldMinusFedAvg"] = crossed(clean["weiszfeld_10"] - clean["fedavg"])
G = {**F, "faceHit": "attacked_target_face_hit_rate"}
for b in (9, 12):
    p, t = ([r for r in side if r["condition"] == f"weiszfeld_10__{a}_b{b}__persistent"] for a in ("projection_boundary", "targeted_actor_bias"))
    result["projection"].append({"byzantine": b, **{k: {"projection": crossed(cube(p, f)), "targeted": crossed(cube(t, f)), "difference": crossed(cube(p, f) - cube(t, f))} for k, f in G.items()}})
logs = {}
for f in EV.glob("*persistent*-training/floor/weiszfeld*/*/distances.csv"):
    r = [list(map(float, l.split(",")[:4])) for l in f.read_text().split()]
    logs.setdefault(f.parent.parent.name, []).extend(r)
result["distances"] = {k: {"smallestFromRound5": min(x[2] for x in v if x[0] > 4), "belowFloorFromRound5": int(sum(x[3] for x in v if x[0] > 4)), "belowFloorRounds1to4": int(sum(x[3] for x in v if x[0] <= 4))} for k, v in sorted(logs.items())}
(OUT / "persistent_floor.json").write_text(json.dumps(result, indent=1) + "\n")
print(json.dumps(result, indent=1))
