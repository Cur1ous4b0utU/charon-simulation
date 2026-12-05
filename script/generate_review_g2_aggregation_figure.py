#!/usr/bin/env python3
import argparse
import csv
import json
import shutil
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np


ROOT = Path(__file__).resolve().parents[1]
LABELS = {
    "fedavg": "FedAvg",
    "weiszfeld_10": "Weiszfeld-10",
    "coordinate_median": "Coordinate\nmedian",
    "trimmed_mean_20": "Trimmed mean\n(20%)",
    "krum": "Krum",
    "multi_krum": "Multi-Krum",
    "median_l2_clipped_fedavg": "Median-L2\nclipped FedAvg",
    "model_replacement": "Model\nreplacement",
    "normalized": "Normalized",
    "min_max": "Adaptive\nmin-max",
}


def read_csv(path):
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def copy_csv(source, target):
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(source, target)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", default="configs/review-c5-b7-g2-v1.json")
    args = parser.parse_args()
    config = json.loads((ROOT / args.config).read_text(encoding="utf-8"))
    run_dir = ROOT / "evidence" / config["output"]["folder"] / config["output"]["runId"]
    c5_dir = ROOT / config["c5"]["summaryRun"]
    b7_dir = ROOT / config["b7"]["summaryRun"]
    matrix_path = run_dir / "attack-operator-b9.csv"
    macro_path = c5_dir / "operator-primary-relay.csv"
    noniid_path = b7_dir / "regime-operator-primary-relay.csv"
    matrix = read_csv(matrix_path); macro = read_csv(macro_path); noniid = read_csv(noniid_path)

    operators = config["c5"]["operators"]; attacks = config["c5"]["attacks"]
    matrix_lookup = {(row["attack"], row["operator"]): row for row in matrix}
    values = np.array([[100 * float(matrix_lookup[(attack, operator)]["estimate"])
                        for operator in operators] for attack in attacks])

    plt.rcParams.update({
        "font.family": "serif", "font.serif": ["Times New Roman", "Times", "DejaVu Serif"],
        "font.size": 8, "axes.titlesize": 8, "axes.labelsize": 8,
        "xtick.labelsize": 7, "ytick.labelsize": 7, "legend.fontsize": 7,
        "pdf.fonttype": 42,
    })
    fig = plt.figure(figsize=(7.15, 3.05))
    grid = fig.add_gridspec(1, 3, width_ratios=[1.50, 1.20, 1.10], wspace=0.58)

    ax = fig.add_subplot(grid[0, 0])
    x_edges = np.arange(len(operators) + 1) - 0.5
    y_edges = np.arange(len(attacks) + 1) - 0.5
    image = ax.pcolormesh(
        x_edges,
        y_edges,
        values,
        cmap="YlGnBu",
        vmin=0,
        vmax=max(5.0, float(values.max())),
        shading="flat",
        edgecolors="none",
    )
    ax.set_xlim(-0.5, len(operators) - 0.5)
    ax.set_ylim(len(attacks) - 0.5, -0.5)
    heatmap_labels = {
        "coordinate_median": "Coord.\nmedian",
        "trimmed_mean_20": "Trimmed\nmean (20%)",
        "median_l2_clipped_fedavg": "Median-L2\nclipped",
    }
    ax.set_xticks(
        range(len(operators)),
        [heatmap_labels.get(item, LABELS[item]) for item in operators],
        rotation=42,
        ha="right",
    )
    ax.set_yticks(range(len(attacks)), [LABELS[item] for item in attacks])
    ax.set_title("(a)", fontweight="bold")
    for i, attack in enumerate(attacks):
        for j, operator in enumerate(operators):
            row = matrix_lookup[(attack, operator)]
            marker = "*" if row["paired_vs_fedavg"] == "LOWER" else "†" if row["paired_vs_fedavg"] == "HIGHER" else ""
            color = "white" if values[i, j] > values.max() * 0.58 else "#111111"
            ax.text(j, i, f"{values[i, j]:.2f}{marker}", ha="center", va="center", color=color, fontsize=6.5)
    colorbar = fig.colorbar(image, ax=ax, fraction=0.035, pad=0.020)
    colorbar.solids.set_rasterized(False)
    colorbar.ax.set_title("%", fontsize=7, pad=3)

    ax = fig.add_subplot(grid[0, 1])
    macro_lookup = {row["operator"]: row for row in macro}
    ypos = np.arange(len(operators))
    estimates = np.array([100 * float(macro_lookup[item]["estimate"]) for item in operators])
    low = np.array([100 * float(macro_lookup[item]["ci95Low"]) for item in operators])
    high = np.array([100 * float(macro_lookup[item]["ci95High"]) for item in operators])
    colors = ["#D95F02" if item == "fedavg" else "#0072B2" if item == "weiszfeld_10" else "#6E6E6E" for item in operators]
    for y, value, lo, hi, color in zip(ypos, estimates, low, high, colors):
        ax.errorbar(value, y, xerr=[[value - lo], [hi - value]], fmt="o", color=color,
                    ecolor=color, capsize=3.5, markersize=5.5, linewidth=1.4)
    macro_labels = {
        "coordinate_median": "Coord. median",
        "trimmed_mean_20": "Trimmed mean",
        "median_l2_clipped_fedavg": "Clipped FedAvg",
    }
    ax.set_yticks(ypos, [macro_labels.get(item, LABELS[item].replace("\n", " ")) for item in operators])
    ax.invert_yaxis(); ax.set_xlabel("Macro relay disagreement (%)")
    ax.set_title("(b)", fontweight="bold")
    ax.grid(axis="x", alpha=0.25); ax.set_axisbelow(True)

    ax = fig.add_subplot(grid[0, 2])
    regimes = ["low", "current", "high"]; x = np.array(config["b7"]["privateRoundCounts"])
    lookup = {(row["regime"], row["operator"]): row for row in noniid}
    styles = {"fedavg": ("#D95F02", "o"), "weiszfeld_10": ("#0072B2", "s"), "multi_krum": ("#009E73", "D")}
    for operator in config["b7"]["operators"]:
        rows = [lookup[(regime, operator)] for regime in regimes]
        estimate = np.array([100 * float(row["estimate"]) for row in rows])
        lo = np.array([100 * float(row["ci95Low"]) for row in rows])
        hi = np.array([100 * float(row["ci95High"]) for row in rows])
        color, marker = styles[operator]
        ax.errorbar(x, estimate, yerr=np.vstack([estimate - lo, hi - estimate]),
                    fmt=marker, linestyle="none", color=color, markersize=5, capsize=3,
                    linewidth=1.5,
                    label=LABELS[operator])
    ax.set_xticks(x, [f"{value}/20" for value in x])
    ax.set_xlabel("Private Non-IID federation rounds")
    ax.set_ylabel("Macro relay disagreement (%)")
    ax.set_title("(c)", fontweight="bold")
    ax.grid(alpha=0.25); ax.set_axisbelow(True)
    ax.legend(frameon=False, loc="upper right", fontsize=7)

    fig.subplots_adjust(left=0.08, right=0.985, top=0.94, bottom=0.30)
    assets = ROOT / "assets" / "current"; assets.mkdir(parents=True, exist_ok=True)
    public = ROOT / "assets"; public.mkdir(parents=True, exist_ok=True)
    stem = config["output"]["assetStem"]
    fig.savefig(assets / f"{stem}.pdf", bbox_inches="tight", pad_inches=0.05)
    fig.savefig(assets / f"{stem}.png", dpi=300, bbox_inches="tight", pad_inches=0.05)
    plt.close(fig)
    shutil.copyfile(assets / f"{stem}.pdf", public / f"{stem}.pdf")
    shutil.copyfile(assets / f"{stem}.png", public / f"{stem}.png")
    copy_csv(matrix_path, assets / "q1_attack_operator_b9.csv")
    copy_csv(macro_path, assets / "q1_aggregation_operator_ci.csv")
    copy_csv(noniid_path, assets / "q1_noniid_sensitivity_ci.csv")
    readme = (
        "# Aggregation and Non-IID uncertainty figure\n\n"
        "Panel (a) is the complete held matrix available under the Phase-5 protocol: three attacks by seven "
        "operators at 9/30 Byzantine workers. It is not a 7-by-7 attack matrix. Asterisks/daggers use paired "
        "95% hierarchical-bootstrap contrasts against FedAvg. Panel (b) reports the Table-XI macro endpoint "
        "with 95% intervals across attacks and corruption levels 3/6/9. Panel (c) reports 4/8/14 private "
        "Non-IID federation rounds as discrete point estimates with 95% intervals and no connecting trend lines. "
        "Lower relay disagreement is favorable. Intervals use "
        "held seeds 1182-1185 and 20,000 bootstrap replicates.\n"
    )
    (assets / f"{stem}.README.md").write_text(readme, encoding="utf-8")
    print(f"Wrote {assets / (stem + '.pdf')}")
    print(f"Wrote {assets / (stem + '.png')}")


if __name__ == "__main__":
    main()
