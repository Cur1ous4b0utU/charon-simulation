#!/usr/bin/env python3
import argparse
import csv
import json
from pathlib import Path

import matplotlib as mpl
import matplotlib.pyplot as plt
import numpy as np

ROOT = Path(__file__).resolve().parents[1]

def load_csv(path):
    with path.open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))

def number(row, key):
    return float(row[key])

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", default="configs/review-a5-projection-boundary-persistent-v1.json")
    parser.add_argument("--run-id", default=None)
    args = parser.parse_args()
    config = json.loads((ROOT / args.config).read_text(encoding="utf-8"))
    run_id = args.run_id or config["outputDefaults"]["analysisRunId"]
    directory = ROOT / "evidence" / config["outputDefaults"]["analysisFolder"] / run_id
    analysis = json.loads((directory / "analysis.json").read_text(encoding="utf-8"))
    metrics = load_csv(directory / "metric-summary.csv")

    mpl.rcParams.update({"font.family":"serif", "font.size":8, "axes.labelsize":8,
        "xtick.labelsize":7, "ytick.labelsize":7, "legend.fontsize":7, "pdf.fonttype":42,
        "ps.fonttype":42, "axes.spines.top":False, "axes.spines.right":False})
    colors = {"targeted_actor_bias":"#0072B2", "projection_boundary":"#D55E00"}
    labels = {"targeted_actor_bias":"Targeted actor-bias", "projection_boundary":"Projection-boundary"}
    fig, axes = plt.subplots(1, 3, figsize=(7.15, 2.75), constrained_layout=False)

    ax = axes[0]
    for corruption, linestyle in [(9, "-"), (12, "--")]:
        for attack in labels:
            condition = f"weiszfeld_10__{attack}_b{corruption}__persistent"
            rows = sorted((row for row in metrics if row["scope"] == "training-round" and row["condition"] == condition),
                key=lambda row: int(float(row["round"])))
            ax.plot([int(float(row["round"])) for row in rows], [100 * number(row, "target_face_hit_rate") for row in rows],
                marker="o", ms=3, lw=1.2, linestyle=linestyle, color=colors[attack],
                label=f"{labels[attack]}, {corruption}/30")
    ax.set_xlabel("Federation round"); ax.set_ylabel("Target-face hit (%)"); ax.set_xticks([5,10,15,20]);
    ax.grid(alpha=.25); ax.text(.5, 1.03, "(a)", transform=ax.transAxes, ha="center", va="bottom", fontweight="bold")

    summaries = {row["condition"]: row for row in analysis["summaries"]}; x = np.array([0,1]); width=.34
    ax = axes[1]
    for offset, attack in [(-width/2,"targeted_actor_bias"),(width/2,"projection_boundary")]:
        rows = [summaries[f"weiszfeld_10__{attack}_b{b}__persistent"] for b in [9,12]]
        values = np.array([100 * number(row,"mean_relay_selection_disagreement") for row in rows])
        low = np.array([100 * number(row,"lcb95_relay_selection_disagreement") for row in rows])
        high = np.array([100 * number(row,"ucb95_relay_selection_disagreement") for row in rows])
        ax.bar(x+offset, values, width, color=colors[attack], alpha=.82, label=labels[attack])
        ax.errorbar(x+offset, values, yerr=[values-low, high-values], fmt="none", ecolor="black", capsize=2, lw=.8)
    ax.set_xticks(x, ["9/30","12/30"]); ax.set_xlabel("Byzantine workers"); ax.set_ylabel("Relay disagreement (%)")
    ax.grid(axis="y", alpha=.25); ax.text(.5, 1.03, "(b)", transform=ax.transAxes, ha="center", va="bottom", fontweight="bold")

    ax = axes[2]
    for offset, attack in [(-width/2,"targeted_actor_bias"),(width/2,"projection_boundary")]:
        rows = [summaries[f"weiszfeld_10__{attack}_b{b}__persistent"] for b in [9,12]]
        values = np.array([number(row,"mean_constrained_utility_delta") for row in rows])
        low = np.array([number(row,"lcb95_constrained_utility_delta") for row in rows])
        high = np.array([number(row,"ucb95_constrained_utility_delta") for row in rows])
        ax.errorbar(x+offset, values, yerr=[values-low, high-values], fmt="o", color=colors[attack],
            capsize=2, ms=3.5, lw=1, label=labels[attack])
    ax.axhline(0, color="0.25", lw=.8); ax.set_xticks(x, ["9/30","12/30"]); ax.set_xlabel("Byzantine workers")
    ax.set_ylabel("Attacked minus clean utility"); ax.grid(axis="y", alpha=.25)
    ax.text(.5, 1.03, "(c)", transform=ax.transAxes, ha="center", va="bottom", fontweight="bold")

    handles, legend_labels = axes[0].get_legend_handles_labels()
    fig.legend(handles, legend_labels, loc="lower center", ncol=2, frameon=False, bbox_to_anchor=(.5, .015))
    fig.subplots_adjust(left=.08, right=.995, top=.88, bottom=.31, wspace=.34)
    output = directory / "review_a5_projection_boundary_persistent"
    fig.savefig(output.with_suffix(".pdf"), bbox_inches="tight")
    fig.savefig(output.with_suffix(".png"), dpi=320, bbox_inches="tight")
    plt.close(fig)

if __name__ == "__main__":
    main()
