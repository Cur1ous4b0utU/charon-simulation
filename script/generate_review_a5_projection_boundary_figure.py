#!/usr/bin/env python3
"""Generate the reviewer-driven A5 projection-boundary diagnostic figure."""

from __future__ import annotations

from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
RUN = (
    ROOT
    / "evidence"
    / "review-a5-projection-boundary"
    / "intrinsic-four-projection-boundary-multiseed-01"
)
ASSETS = ROOT / "assets"
CURRENT = ASSETS / "current"
FILENAME = "review_a5_projection_boundary_attack"


def row(frame: pd.DataFrame, corruption: int, condition: str, endpoint: str) -> pd.Series:
    selected = frame[
        (frame.byzantine_workers == corruption)
        & (frame.condition == condition)
        & (frame.endpoint == endpoint)
    ]
    if len(selected) != 1:
        raise RuntimeError(f"Missing A5 figure row: {corruption}/{condition}/{endpoint}")
    return selected.iloc[0]


def bar_values(frame: pd.DataFrame, endpoint: str, corruptions: list[int], conditions: list[str]):
    estimates, lower, upper = [], [], []
    for condition in conditions:
        condition_rows = [row(frame, corruption, condition, endpoint) for corruption in corruptions]
        estimates.append([item.estimate for item in condition_rows])
        lower.append([item.estimate - item.ci95Low for item in condition_rows])
        upper.append([item.ci95High - item.estimate for item in condition_rows])
    return np.asarray(estimates), np.asarray(lower), np.asarray(upper)


def grouped_bars(ax, frame: pd.DataFrame, endpoint: str, ylabel: str, corruptions: list[int],
                 conditions: list[str], colors: list[str], legend: bool = False) -> None:
    values, lower, upper = bar_values(frame, endpoint, corruptions, conditions)
    x = np.arange(len(corruptions)); width = 0.34
    for index, condition in enumerate(conditions):
        offset = (index - (len(conditions) - 1) / 2) * width
        ax.bar(x + offset, values[index], width=width, color=colors[index], alpha=0.92,
               label={"targeted_actor_bias": "Targeted actor-bias",
                      "projection_boundary": "Projection-boundary"}[condition])
        ax.errorbar(x + offset, values[index], yerr=np.vstack([lower[index], upper[index]]),
                    fmt="none", ecolor="#222222", elinewidth=0.8, capsize=2)
    ax.set_xticks(x, [f"{value}/30" for value in corruptions])
    ax.set_xlabel("Byzantine workers")
    ax.set_ylabel(ylabel)
    ax.grid(axis="y", alpha=0.22)
    if legend:
        ax.legend(frameon=False, loc="best", ncol=1)


def main() -> None:
    summary = pd.read_csv(RUN / "metric-summary.csv")
    corruptions = [9, 12]
    conditions = ["targeted_actor_bias", "projection_boundary"]
    colors = ["#0072B2", "#D55E00"]

    plt.rcParams.update({
        "font.family": "DejaVu Serif",
        "font.size": 8,
        "axes.titlesize": 8,
        "axes.labelsize": 8,
        "legend.fontsize": 7,
        "xtick.labelsize": 7,
        "ytick.labelsize": 7,
        "pdf.fonttype": 42,
        "ps.fonttype": 42,
    })
    fig, axes = plt.subplots(2, 2, figsize=(7.16, 4.25), constrained_layout=True)

    ax = axes[0, 0]
    endpoint_labels = [("projection_activation_rate", "Activation"),
                       ("target_face_hit_rate", "Target-face hit")]
    x = np.arange(4); width = 0.34
    group_labels = [f"{b}/30\n{label}" for b in corruptions for _, label in endpoint_labels]
    for condition_index, condition in enumerate(conditions):
        values, lows, highs = [], [], []
        for corruption in corruptions:
            for endpoint, _ in endpoint_labels:
                item = row(summary, corruption, condition, endpoint)
                values.append(item.estimate); lows.append(item.estimate - item.ci95Low)
                highs.append(item.ci95High - item.estimate)
        offset = (condition_index - 0.5) * width
        ax.bar(x + offset, values, width=width, color=colors[condition_index], alpha=0.92,
               label="Targeted actor-bias" if condition_index == 0 else "Projection-boundary")
        ax.errorbar(x + offset, values, yerr=np.vstack([lows, highs]), fmt="none",
                    ecolor="#222222", elinewidth=0.8, capsize=2)
    ax.set_xticks(x, group_labels)
    ax.set_ylabel("Rate (%)")
    ax.grid(axis="y", alpha=0.22)
    ax.legend(frameon=False, loc="upper left")
    ax.set_title("(a)", fontweight="bold", pad=3)

    ax = axes[0, 1]
    grouped_bars(ax, summary, "conditional_median_projection_correction_inf",
                 r"Conditional correction $\|\widetilde{w}-\widehat{w}\|_\infty$",
                 corruptions, conditions, colors)
    ax.set_title("(b)", fontweight="bold", pad=3)

    ax = axes[1, 0]
    grouped_bars(ax, summary, "relay_selection_disagreement", "Relay disagreement (%)",
                 corruptions, conditions, colors)
    ax.set_title("(c)", fontweight="bold", pad=3)

    ax = axes[1, 1]
    grouped_bars(ax, summary, "utility_delta_vs_clean", "Attacked minus clean utility",
                 corruptions, conditions, colors)
    ax.axhline(0, color="#333333", linewidth=0.8)
    ax.set_title("(d)", fontweight="bold", pad=3)

    for destination in (ASSETS, CURRENT, RUN):
        destination.mkdir(parents=True, exist_ok=True)
        fig.savefig(destination / f"{FILENAME}.pdf", bbox_inches="tight")
        fig.savefig(destination / f"{FILENAME}.png", dpi=300, bbox_inches="tight")
    plt.close(fig)


if __name__ == "__main__":
    main()
