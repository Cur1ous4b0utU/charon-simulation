#!/usr/bin/env python3
import json, sys, zlib
from pathlib import Path
import numpy as np

src = Path(sys.argv[1]); out = Path(__file__).resolve().parents[2] / "revision-results"
rows = [json.loads(l) for l in open(src / "attack_cells.jsonl")]
A = sorted({r["actor"] for r in rows}); W = sorted({r["seed"] for r in rows})
cells = {}
for r in rows:
    m = cells.setdefault((r["attack"], r["byzantine"], r["aggregator"]), [[[[], []] for _ in W] for _ in A])
    c = m[A.index(r["actor"])][W.index(r["seed"])]; c[0].append(r["utilityChange"]); c[1].append(100 * r["disagreement"])
cells = {k: np.array([[[np.mean(x) for x in c] for c in a] for a in m]) for k, m in cells.items()}

def ci(d, label, reps=20000):
    g = np.random.default_rng(zlib.crc32(label.encode()))
    a, w = g.multinomial(len(A), [1 / len(A)] * len(A), reps) / len(A), g.multinomial(len(W), [1 / len(W)] * len(W), reps) / len(W)
    e = np.einsum("ri,ij,rj->r", a, d, w)
    return [float(d.mean()), *map(float, np.quantile(e, [0.025, 0.975]))]

if __name__ == "__main__":
    rep = {}
    for k, d in sorted(cells.items(), key=str):
        name = "|".join(map(str, k)); fed = cells.get((k[0], k[1], "fedavg"))
        rep[name] = {"utilityChange": ci(d[..., 0], name + "u"), "disagreementPercent": ci(d[..., 1], name + "d")}
        if fed is not None and k[2] != "fedavg": rep[name]["disagreementMinusFedAvg"] = ci(d[..., 1] - fed[..., 1], name + "f")
    ops = ["fedavg", "weiszfeld_revised", "coordinate_median", "trimmed_mean", "krum", "multi_krum"]
    att = [a for a in dict.fromkeys(k[0] for k in cells) if (a, 9, "krum") in cells]
    for o in ops:
        d = np.mean([cells[a, b, o] for a in att for b in (3, 6, 9)], axis=0); f = np.mean([cells[a, b, "fedavg"] for a in att for b in (3, 6, 9)], axis=0)
        rep["macro|" + o] = {"disagreementPercent": ci(d[..., 1], "m" + o), "disagreementMinusFedAvg": ci(d[..., 1] - f[..., 1], "mf" + o), "utilityChange": ci(d[..., 0], "mu" + o)}
    json.dump(rep, open(out / "attack_intervals.json", "w"), indent=1)
    show = lambda i, s, b: print(f"\n{s}, {b}/30\n" + " " * 20 + " ".join(o[:9].rjust(9) for o in ops) + "\n" + "\n".join(a.ljust(20) + " ".join(((f"%.{4 if i == 0 else 2}f" % cells[a, b, o][..., i].mean()) + ("*" if i == 0 and rep[f"{a}|{b}|{o}"]["utilityChange"][2] < 0 else "")).rjust(9) if (a, b, o) in cells else "-".rjust(9) for o in ops) for a in att))
    for b in (3, 6, 9, 12): show(0, "utility change", b); show(1, "disagreement %", b)
    for o in ops: print(o, {k: [round(x, 4) for x in v] for k, v in rep["macro|" + o].items()})
    print(att, [k for k in cells if k[0] not in att][:12])
