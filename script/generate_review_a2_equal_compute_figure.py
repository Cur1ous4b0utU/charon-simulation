#!/usr/bin/env python3
"""Generate the manuscript-ready Review A2 compute/utility frontier."""

from __future__ import annotations

import json
import shutil
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
from matplotlib.font_manager import FontProperties
from matplotlib.text import Text


ROOT = Path(__file__).resolve().parents[1]
RUN = ROOT / "evidence" / "review-a2-equal-compute" / "intrinsic-four-charon-mpc-equal-compute-canonical-01"
CURRENT = ROOT / "assets" / "current"
ASSETS = ROOT / "assets"
WINDOWS_FONTS = Path("C:/Windows/Fonts")


def apply_times_roman(fig: plt.Figure) -> None:
    faces = {
        (False, False): WINDOWS_FONTS / "times.ttf",
        (True, False): WINDOWS_FONTS / "timesbd.ttf",
        (False, True): WINDOWS_FONTS / "timesi.ttf",
        (True, True): WINDOWS_FONTS / "timesbi.ttf",
    }
    if not all(path.exists() for path in faces.values()):
        return
    for text in fig.findobj(match=Text):
        weight = text.get_fontweight()
        bold = (isinstance(weight, (int, float)) and weight >= 600) or str(weight).lower() in {
            "bold", "heavy", "semibold", "demibold", "black"
        }
        italic = str(text.get_fontstyle()).lower() in {"italic", "oblique"}
        text.set_fontproperties(FontProperties(fname=str(faces[(bold, italic)]), size=text.get_fontsize()))


def main() -> None:
    summary = pd.read_csv(RUN / "frontier-summary.csv")
    contrasts = pd.read_csv(RUN / "paired-contrasts.csv")
    gate = json.loads((RUN / "gate.json").read_text(encoding="utf-8"))
    source_rows = [json.loads(line) for line in (
        ROOT / "evidence" / "review-phase11-final-statistics"
        / "intrinsic-four-final-statistical-expansion-canonical-01" / "cell-checkpoint.jsonl"
    ).read_text(encoding="utf-8").splitlines() if line]
    policy_rows = [row for row in source_rows if row["key"].startswith("policies|")]
    charon_utility = float(np.mean([row["charon"]["constrainedUtility"] for row in policy_rows]))

    count = summary[summary.frontier_type == "candidate_count"].copy()
    count["order"] = count.budget_label.map({"4": 4, "8": 8, "16": 16, "24": 24, "full": 38})
    count = count.sort_values("order")
    count_contrasts = contrasts[contrasts.frontier_type == "candidate_count"].copy()
    count_contrasts["order"] = count_contrasts.budget_label.map({"4": 4, "8": 8, "16": 16, "24": 24, "full": 38})
    count_contrasts = count_contrasts.sort_values("order")
    equal_wall = summary[(summary.frontier_type == "wall_clock") & (summary.budget_label == "1x")].iloc[0]
    equal_contrast = contrasts[(contrasts.frontier_type == "wall_clock") & (contrasts.budget_label == "1x")].iloc[0]

    plt.rcParams.update({
        "font.family": "STIXGeneral", "font.size": 8.5, "axes.titlesize": 8.5,
        "axes.labelsize": 8.5, "legend.fontsize": 7.5, "xtick.labelsize": 7.5,
        "ytick.labelsize": 7.5, "mathtext.fontset": "stix",
        "pdf.fonttype": 42, "ps.fonttype": 42,
    })
    fig, axes = plt.subplots(1, 2, figsize=(7.16, 3.0), constrained_layout=True)

    ax = axes[0]
    ax.plot(count.median_decision_ms, count.mean_constrained_utility, "o-", color="#d55e00",
            lw=1.6, ms=5, label="Finite MPC candidate frontier")
    label_layout = {
        "4": {"offset": (0, 10), "ha": "right", "va": "bottom"},
        "8": {"offset": (4, 10), "ha": "right", "va": "bottom"},
        "16": {"offset": (3, 10), "ha": "right", "va": "bottom"},
        "24": {"offset": (3, 12), "ha": "right", "va": "bottom"},
        "full": {"offset": (-3, 5), "ha": "right", "va": "bottom"},
    }
    for _, row in count.iterrows():
        label = ("Full 38-target\nshortlist" if row.budget_label == "full"
                 else f"E={row.budget_label}")
        layout = label_layout[row.budget_label]
        ax.annotate(label, (row.median_decision_ms, row.mean_constrained_utility),
                    xytext=layout["offset"], textcoords="offset points", fontsize=8.0,
                    ha=layout["ha"], va=layout["va"], clip_on=True,
                    zorder=6,
                    bbox={"facecolor": "white", "edgecolor": "none", "alpha": 1.0, "pad": .65})
    ax.scatter([gate["timing"]["charonMedianMs"]], [charon_utility], marker="*", s=95,
               color="#0072b2", zorder=4, label="CHARON")
    ax.scatter([equal_wall.median_decision_ms], [equal_wall.mean_constrained_utility], marker="D", s=34,
               color="#009e73", zorder=4, label="MPC @ 5.58 ms (median E=2)")
    ax.set_xlabel("Median control-decision latency (ms)")
    ax.set_ylabel("Mean constrained utility")
    ax.set_title("(a)", fontsize=8.5, fontweight="bold", pad=4)
    ax.margins(x=.06, y=.22)
    ax.grid(True, alpha=.22)
    ax.legend(loc="lower right", frameon=False)

    ax = axes[1]
    x = count.median_decision_ms.to_numpy()
    y = count_contrasts.estimate.to_numpy()
    lower = y - count_contrasts.lower.to_numpy()
    upper = count_contrasts.upper.to_numpy() - y
    ax.errorbar(x, y, yerr=np.vstack([lower, upper]), fmt="o-", color="#d55e00",
                lw=1.5, ms=4.5, capsize=2.5, label="Candidate-count frontier")
    ax.errorbar([equal_wall.median_decision_ms], [equal_contrast.estimate],
                yerr=[[equal_contrast.estimate - equal_contrast.lower],
                      [equal_contrast.upper - equal_contrast.estimate]],
                fmt="D", color="#009e73", ms=5, capsize=2.5,
                label="5.58 ms budget (median E=2)")
    ax.axhline(0, color="#333333", lw=1)
    ax.axhline(-0.003, color="#777777", lw=1, ls="--")
    x_min, x_max = ax.get_xlim()
    ax.text(x_max - 0.018 * (x_max - x_min), -0.0028, "NI margin",
            ha="right", va="bottom", fontsize=7.8, color="#666666")
    ax.set_xlabel("Median MPC control-decision latency (ms)")
    ax.set_ylabel("CHARON − MPC constrained utility")
    ax.set_title("(b)", fontsize=8.5, fontweight="bold", pad=4)
    ax.grid(True, alpha=.22)
    ax.legend(loc="upper right", frameon=False)

    apply_times_roman(fig)
    CURRENT.mkdir(parents=True, exist_ok=True)
    ASSETS.mkdir(parents=True, exist_ok=True)
    current_png = CURRENT / "review_a2_equal_compute_frontier.png"
    current_pdf = CURRENT / "review_a2_equal_compute_frontier.pdf"
    fig.savefig(current_png, dpi=300, bbox_inches="tight")
    fig.savefig(current_pdf, bbox_inches="tight")
    shutil.copyfile(current_png, ASSETS / current_png.name)
    shutil.copyfile(current_pdf, ASSETS / current_pdf.name)
    table = summary.copy()
    current_csv = CURRENT / "review_a2_equal_compute_frontier.csv"
    table.to_csv(current_csv, index=False)
    shutil.copyfile(current_csv, ASSETS / current_csv.name)
    plt.close(fig)


if __name__ == "__main__":
    main()
