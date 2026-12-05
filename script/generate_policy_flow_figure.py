#!/usr/bin/env python3
"""Render the mathematically precise bounded-policy activation figures.

The figure is descriptive only: it preserves the frozen Scenario-1 counts
and movement summaries and does not recompute or alter any experiment.  The
standalone projection schematic belongs with the method, while the flow and
movement panels remain an evaluation figure.
"""
from __future__ import annotations

import shutil
from pathlib import Path
from typing import Optional

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.path import Path as MplPath
from matplotlib.patches import FancyArrowPatch, PathPatch, Polygon, Rectangle


ROOT = Path(__file__).resolve().parents[1]
CURRENT = ROOT / "assets" / "current"
PUBLIC = ROOT / "assets"
STEM = "fig_policy_flow"
SCHEMATIC_STEM = "fig_policy_projection_schematic"
EVALUATION_STEM = "fig_policy_activation_results"

BLUE = "#0072B2"
SKY = "#56B4E9"
ORANGE = "#D55E00"
GREEN = "#009E73"
RED = "#CC3366"
DARK = "#52697D"
GRID = "#D7DEE5"


def configure_style() -> None:
    plt.rcParams.update({
        "font.family": "serif",
        "font.serif": ["Times New Roman", "Times", "DejaVu Serif"],
        "font.size": 8,
        "axes.titlesize": 8,
        "axes.labelsize": 8,
        "xtick.labelsize": 7,
        "ytick.labelsize": 7,
        "legend.fontsize": 7,
        "axes.linewidth": 0.65,
        "pdf.fonttype": 42,
        "ps.fonttype": 42,
    })


def panel_geometry(ax: plt.Axes, panel_label: Optional[str] = "(a)") -> None:
    ax.set_xlim(0, 1)
    ax.set_ylim(0, 1)
    ax.axis("off")

    # The shaded rectangle depicts coordinate bounds only. The true feasible
    # set additionally lies on the constant-sum hyperplane (omitted in 2-D).
    coordinate_box = Rectangle((0.18, 0.16), 0.72, 0.68,
                               facecolor="#EEF1F4", edgecolor="none", zorder=0)
    ax.add_patch(coordinate_box)
    # Illustrative L-infinity movement box around the current policy.
    rate_box = Rectangle((0.34, 0.27), 0.38, 0.38,
                         facecolor=SKY, alpha=0.22, edgecolor=BLUE,
                         linewidth=0.9, linestyle="--", zorder=1)
    ax.add_patch(rate_box)
    ax.text(0.72, 0.245, "box bounds of\n" + r"$\mathcal{W}(\mathbf{w}_k)$",
            ha="right", va="top", color=BLUE, fontsize=6.7, linespacing=1.08)

    wk = (0.60, 0.40)
    proposal = (0.28, 0.73)
    # Place the projected proposal on the upper boundary of the illustrated
    # feasible box. This makes the 2-D Euclidean-projection geometry explicit.
    projected = (0.50, 0.65)

    # Draw the proposal vector and its arrowhead separately so the head can
    # sit near v without touching either marker or the projection path.
    orange_tail = (0.585, 0.415)
    orange_base = (0.322, 0.687)
    orange_tip = (0.300, 0.710)
    ax.plot([orange_tail[0], orange_base[0]],
            [orange_tail[1], orange_base[1]],
            color=ORANGE, linewidth=0.95, solid_capstyle="round", zorder=2)
    ax.add_patch(Polygon(
        [orange_tip, (0.3162, 0.6815), (0.3278, 0.6925)],
        closed=True, facecolor=ORANGE, edgecolor=ORANGE,
        linewidth=0.35, zorder=3,
    ))
    # Draw the projection path and arrowhead separately. This avoids the
    # malformed last dash produced when a dashed FancyArrowPatch joins a
    # short path to an arrowhead, and keeps it clear of the orange vector.
    curve_start = (0.302, 0.742)
    curve_control = (0.385, 0.738)
    arrow_base = (0.458, 0.670)
    arrow_tip = (0.482, 0.658)
    curve = MplPath(
        [curve_start, curve_control, arrow_base],
        [MplPath.MOVETO, MplPath.CURVE3, MplPath.CURVE3],
    )
    ax.add_patch(PathPatch(
        curve, facecolor="none", edgecolor=RED, linewidth=0.8,
        linestyle=(0, (3, 2)), capstyle="round", joinstyle="round", zorder=2,
    ))
    ax.add_patch(Polygon(
        [arrow_tip, (0.462, 0.678), (0.454, 0.662)],
        closed=True, facecolor=RED, edgecolor=RED, linewidth=0.4, zorder=3,
    ))
    ax.plot(*wk, "o", color="#111111", markersize=3.8, zorder=4)
    ax.plot(*proposal, "o", color=ORANGE, markersize=3.8, zorder=4)
    ax.plot(*projected, "o", color=RED, markersize=3.8, zorder=4)
    ax.text(wk[0] + 0.02, wk[1] - 0.04, r"$\mathbf{w}_k$", fontsize=7)
    ax.text(proposal[0] - 0.02, proposal[1] + 0.04, r"$\mathbf{v}$", color=ORANGE,
            ha="right", fontsize=7)
    ax.text(projected[0] + 0.02, projected[1] + 0.03,
            r"$\widehat{\mathbf{w}}_{k+1}$", color=RED, fontsize=7)
    ax.text(0.30, 0.48, r"$\eta H a_k$", color=ORANGE, fontsize=7)

    ax.annotate("", xy=(0.76, 0.65), xytext=(0.76, 0.40),
                arrowprops=dict(arrowstyle="<->", linewidth=0.8, color=BLUE))
    ax.text(0.79, 0.525, r"$\Delta_{\max}$", color=BLUE, va="center", fontsize=7)

    # Coordinate axes are schematic, not numerical. Draw each axis as one
    # continuous patch so the shaft and arrowhead meet without a visible kink.
    axis_style = dict(
        arrowstyle="->",
        mutation_scale=8.5,
        linewidth=0.7,
        color="#536878",
        shrinkA=0,
        shrinkB=0,
        capstyle="round",
        joinstyle="miter",
        zorder=5,
    )
    ax.add_patch(FancyArrowPatch((0.12, 0.10), (0.96, 0.10), **axis_style))
    ax.add_patch(FancyArrowPatch((0.12, 0.10), (0.12, 0.96), **axis_style))
    ax.text(0.96, 0.06, r"$w_j$", ha="right", color="#536878", fontsize=7)
    ax.text(0.08, 0.95, r"$w_i$", ha="right", va="top", color="#536878", fontsize=7)
    if panel_label:
        ax.text(0.04, 1.01, panel_label, transform=ax.transAxes,
                fontweight="bold", fontsize=8)


def panel_flow(ax: plt.Axes, panel_label: str = "(b)") -> None:
    ax.set_xlim(0, 1)
    ax.set_ylim(0, 1)
    ax.axis("off")
    left, width = 0.04, 0.92

    ax.text(0.50, 0.96, "Actor proposals at epoch boundaries", ha="center", va="top")
    ax.add_patch(Rectangle((left, 0.77), width, 0.12, color=DARK))
    ax.text(0.50, 0.83, "36,000 frozen control decisions", color="white",
            ha="center", va="center")

    ax.add_patch(Rectangle((left, 0.62), width, 0.15, facecolor="white",
                           edgecolor="#8292A2", linewidth=0.6))
    ax.text(left + 0.02, 0.695, "Feasible-set projection (32.4% modified)",
            ha="left", va="center")

    feasible_fraction = 24_347 / 36_000
    modified_fraction = 11_653 / 36_000
    ax.add_patch(Rectangle((left, 0.51), width * feasible_fraction, 0.11,
                           facecolor=SKY, edgecolor="none", alpha=0.82))
    ax.add_patch(Rectangle((left + width * feasible_fraction, 0.51),
                           width * modified_fraction, 0.11,
                           facecolor=ORANGE, edgecolor="none", alpha=0.82))
    ax.text(left + width * feasible_fraction / 2, 0.565, "already feasible 24,347",
            ha="center", va="center", color="white", fontsize=7)
    ax.text(left + width * (feasible_fraction + modified_fraction / 2), 0.565,
            "11,653", ha="center", va="center", color="white", fontsize=7)

    ax.add_patch(Rectangle((left, 0.35), width, 0.16, facecolor="white",
                           edgecolor="#8292A2", linewidth=0.6))
    ax.text(left + 0.02, 0.43, r"Accept-or-hold gate $\mathcal{G}_{\rm cal}$",
            ha="left", va="center")

    accepted_fraction = 35_830 / 36_000
    ax.add_patch(Rectangle((left, 0.24), width * accepted_fraction, 0.11,
                           facecolor=GREEN, edgecolor="none", alpha=0.82))
    ax.text(left + width * accepted_fraction / 2, 0.295,
            "accepted 35,830 (99.53%)", ha="center", va="center",
            color="white", fontsize=7)
    hold_x = left + width * accepted_fraction
    ax.plot([hold_x, hold_x], [0.35, 0.205], color=RED, linewidth=0.8)
    ax.text(hold_x, 0.175,
            r"held 170 (0.47%): $\mathbf{w}_{k+1}=\mathbf{w}_k$",
            ha="right", va="top", color=RED, fontsize=7)

    ax.text(0.50, -0.075,
            "all resulting states satisfy\n" +
            r"$\mathbf{1}^{\mathsf{T}}\mathbf{w}=100$ and $12\leq w_j\leq38$",
            ha="center", va="bottom", color="#4D5966", fontsize=6.4,
            linespacing=1.05)
    ax.text(0.00, 1.01, panel_label, transform=ax.transAxes,
            fontweight="bold", fontsize=8)


def panel_movement(ax: plt.Axes, panel_label: str = "(c)") -> None:
    ax.set_xlim(0, 17.5)
    ax.set_ylim(-0.65, 2.85)
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.grid(axis="x", color=GRID, linewidth=0.55)
    ax.set_axisbelow(True)
    ax.set_xlabel("Movement (weight units)")
    ax.set_xticks([0, 4, 8, 12, 16])
    ax.set_yticks([2, 1, 0])
    ax.set_yticklabels([
        r"$\|\eta H a_k\|_\infty$",
        r"$\|\Delta\widehat{w}\|_\infty$",
        r"$\|\Delta w\|_1$",
    ])

    pre_median = 2.241
    post_median, post_p95 = 2.190, 3.523
    accepted_median, accepted_p95 = 4.613, 7.533

    ax.plot(pre_median, 2, marker="d", color=ORANGE, markersize=4.2)
    ax.errorbar(post_median, 1, xerr=[[0], [post_p95 - post_median]], fmt="o",
                color=BLUE, markersize=4.0, capsize=3, linewidth=1.0)
    ax.errorbar(accepted_median, 0, xerr=[[0], [accepted_p95 - accepted_median]], fmt="^",
                color=GREEN, markersize=4.5, capsize=3, linewidth=1.0)

    ax.vlines(4, 0.72, 1.28, color=RED, linewidth=1.0)
    ax.vlines(16, -0.28, 0.28, color=RED, linewidth=1.0)
    ax.text(4, 1.38, r"$\Delta_{\max}$", color=RED, ha="center", fontsize=7)
    ax.text(16, 0.38, r"$4\Delta_{\max}$", color=RED, ha="center", fontsize=7)

    ax.text(0.50, 1.075, "median; P95 where shown",
            transform=ax.transAxes, ha="center", color="#4D5966", fontsize=7)
    ax.text(0.00, 1.075, panel_label, transform=ax.transAxes,
            fontweight="bold", fontsize=8)


def build() -> plt.Figure:
    configure_style()
    fig = plt.figure(figsize=(7.15, 2.55))
    # Explicit panel placement removes the unused (a)-(b) gutter while
    # reserving enough left margin for panel (c)'s mathematical tick labels.
    panel_geometry(fig.add_axes([0.015, 0.20, 0.22, 0.70]))
    panel_flow(fig.add_axes([0.235, 0.20, 0.44, 0.70]))
    panel_movement(fig.add_axes([0.75, 0.20, 0.235, 0.70]))
    return fig


def build_schematic() -> plt.Figure:
    """Build the standalone illustrative method schematic."""
    configure_style()
    fig = plt.figure(figsize=(3.35, 2.55))
    panel_geometry(fig.add_axes([0.02, 0.08, 0.96, 0.88]), panel_label=None)
    return fig


def build_evaluation() -> plt.Figure:
    """Build the two-panel frozen evaluation result."""
    configure_style()
    fig = plt.figure(figsize=(7.15, 2.55))
    panel_flow(fig.add_axes([0.025, 0.20, 0.56, 0.70]), panel_label="(a)")
    panel_movement(fig.add_axes([0.70, 0.20, 0.285, 0.70]), panel_label="(b)")
    return fig


def save_figure(fig: plt.Figure, stem: str) -> None:
    for suffix in ("pdf", "png"):
        target = PUBLIC / f"{stem}.{suffix}"
        fig.savefig(target, dpi=300 if suffix == "png" else None,
                    bbox_inches="tight", facecolor="white")
        try:
            shutil.copyfile(target, CURRENT / target.name)
        except PermissionError:
            # A desktop PDF preview can temporarily lock the current alias.
            # The canonical public artifact has already been written safely.
            print(f"Warning: current alias is open and was not replaced: {CURRENT / target.name}")


def main() -> None:
    CURRENT.mkdir(parents=True, exist_ok=True)
    PUBLIC.mkdir(parents=True, exist_ok=True)
    figures = [
        (build(), STEM),
        (build_schematic(), SCHEMATIC_STEM),
        (build_evaluation(), EVALUATION_STEM),
    ]
    for fig, stem in figures:
        save_figure(fig, stem)
        plt.close(fig)
        print(f"Policy-flow figure written to {PUBLIC / (stem + '.pdf')}")


if __name__ == "__main__":
    main()
