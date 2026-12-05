"""Plot the post-final V2.9.5 component ablation without changing its statistics."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np


LABELS = {
    "a0_full": "Full CHARON",
    "a1_no_dagger": "w/o DAgger",
    "a2_no_shared_coverage": "w/o shared coverage",
    "a3_fedavg": "FedAvg",
    "a4_no_runtime_shield": "w/o runtime shield",
}
ATTACKS = ["sign_flip", "model_replacement", "alie"]
ATTACK_LABELS = ["Sign flip", "Model replacement", "ALIE"]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--input-dir", required=True)
    parser.add_argument("--output-dir", required=True)
    args = parser.parse_args()
    source = Path(args.input_dir)
    output = Path(args.output_dir)
    output.mkdir(parents=True, exist_ok=True)
    summary = json.loads((source / "summary.json").read_text(encoding="utf-8"))

    clean = {row["variant"]: row for row in summary["cleanSummary"]}
    clean_order = ["a1_no_dagger", "a2_no_shared_coverage", "a3_fedavg", "a4_no_runtime_shield"]
    y = np.arange(len(clean_order))
    means = np.array([clean[key]["mean"] for key in clean_order])
    lows = np.array([clean[key]["ci95Low"] for key in clean_order])
    highs = np.array([clean[key]["ci95High"] for key in clean_order])

    fig, axes = plt.subplots(1, 2, figsize=(13.4, 5.2), gridspec_kw={"width_ratios": [1.02, 1.28]})
    ax = axes[0]
    ax.axvline(0, color="#222222", linewidth=1.1)
    ax.errorbar(means, y, xerr=np.vstack([means - lows, highs - means]), fmt="o",
                color="#1676B3", ecolor="#1676B3", capsize=4, linewidth=1.8, markersize=7)
    ax.set_yticks(y, [LABELS[key] for key in clean_order])
    ax.invert_yaxis()
    ax.set_xlabel("Paired constrained-utility difference\n(variant - Full CHARON)")
    ax.set_title("(a) Clean component attribution")
    ax.grid(axis="x", alpha=0.25)

    ax = axes[1]
    attack_summary = {(row["variant"], row["condition"]): row for row in summary["attackSummary"]}
    variants = ["a0_full", "a2_no_shared_coverage", "a3_fedavg"]
    colors = ["#1676B3", "#D95F02", "#159D72"]
    offsets = [-0.22, 0.0, 0.22]
    x = np.arange(len(ATTACKS))
    ax.axhline(0, color="#222222", linewidth=1.0)
    for variant, color, offset in zip(variants, colors, offsets):
        rows = [attack_summary[(variant, attack)] for attack in ATTACKS]
        values = np.array([row["mean"] for row in rows])
        low = np.array([row["ci95Low"] for row in rows])
        high = np.array([row["ci95High"] for row in rows])
        ax.errorbar(x + offset, values, yerr=np.vstack([values - low, high - values]),
                    fmt="o", color=color, ecolor=color, capsize=3.5, linewidth=1.5,
                    markersize=6, label=LABELS[variant])
    ax.set_xticks(x, ATTACK_LABELS, rotation=12, ha="right")
    ax.set_ylabel("Paired constrained-utility difference\n(attacked - clean)")
    ax.set_title("(b) Federation-robustness attribution")
    ax.grid(axis="y", alpha=0.25)
    ax.legend(loc="upper center", bbox_to_anchor=(0.5, -0.23), ncol=3, frameon=False)

    # FedAvg collapses by roughly two orders of magnitude for two attacks.
    # Preserve that full scale while making the geometric-median near-zero
    # effects and confidence intervals readable in a transparent inset.
    zoom = ax.inset_axes([0.39, 0.42, 0.57, 0.30])
    zoom.axhline(0, color="#222222", linewidth=0.8)
    for variant, color, offset in zip(variants, colors, offsets):
        rows = [attack_summary[(variant, attack)] for attack in ATTACKS]
        values = np.array([row["mean"] for row in rows])
        low = np.array([row["ci95Low"] for row in rows])
        high = np.array([row["ci95High"] for row in rows])
        zoom.errorbar(x + offset, values, yerr=np.vstack([values - low, high - values]),
                      fmt="o", color=color, ecolor=color, capsize=2.2,
                      linewidth=1.0, markersize=4)
    zoom.set_ylim(-0.0010, 0.00045)
    zoom.set_xticks(x, ["SF", "MR", "ALIE"])
    zoom.set_title("Near-zero region", fontsize=8, pad=2)
    zoom.tick_params(axis="both", labelsize=7)
    zoom.grid(axis="y", alpha=0.2)

    fig.suptitle("CHARON post-final component ablation", fontsize=14, fontweight="bold")
    model_seeds = clean[clean_order[0]]["modelSeeds"]
    workload_cells = clean[clean_order[0]]["workloadCells"]
    completion = json.loads((source / "complete.json").read_text(encoding="utf-8"))
    environment_seeds = len(completion["environmentSeeds"])
    cells_per_seed = workload_cells // max(1, environment_seeds)
    scope = "Pilot/schema check; not manuscript evidence." if summary.get("pilot") else "Secondary explanatory evidence."
    fig.text(0.5, 0.012,
             f"{model_seeds} model seeds x {environment_seeds} fresh environment seeds x {cells_per_seed} cells; "
             "points are paired means, "
             f"bars are two-way bootstrap 95% CIs. {scope}",
             ha="center", fontsize=9)
    fig.subplots_adjust(left=0.19, right=0.98, top=0.84, bottom=0.30, wspace=0.34)
    for suffix in ("pdf", "png"):
        fig.savefig(output / f"v295_component_ablation.{suffix}", dpi=300, bbox_inches="tight")
    plt.close(fig)
    print(f"V2.9.5 component-ablation figure written to {output}")


if __name__ == "__main__":
    main()
