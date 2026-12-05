#!/usr/bin/env python3
"""Regenerate submission Figures 8 and 9 from frozen canonical evidence.

This script performs plotting only. It does not rerun an experiment, alter an
endpoint, or recompute confidence intervals.  The vector PDFs use the filenames
referenced by the submission LaTeX source; 300-dpi PNGs are emitted for visual
quality assurance.
"""

from __future__ import annotations

import csv
import hashlib
import json
import shutil
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
from matplotlib.font_manager import FontProperties
from matplotlib.text import Text


ROOT = Path(__file__).resolve().parents[1]
ASSETS_CURRENT = ROOT / "assets" / "current"
ASSETS_PUBLIC = ROOT / "assets"
WINDOWS_FONTS = Path("C:/Windows/Fonts")

TRACE_SOURCE = (
    ROOT
    / "evidence/review-phase7-external-trace-replay"
    / "intrinsic-four-external-trace-replay-heldout-r3-01"
    / "summary.json"
)
AGGREGATION_CONFIG = ROOT / "configs/review-c5-b7-g2-v1.json"

BLUE = "#0072B2"
ORANGE = "#D95F02"
GREEN = "#009E73"
PINK = "#CC79A7"
GRAY = "#6E6E6E"

OPERATOR_LABELS = {
    "fedavg": "FedAvg",
    "weiszfeld_10": "Weiszfeld-10",
    "coordinate_median": "Coord. median",
    "trimmed_mean_20": "Trimmed mean (20%)",
    "krum": "Krum",
    "multi_krum": "Multi-Krum",
    "median_l2_clipped_fedavg": "Clipped FedAvg",
}

ATTACK_LABELS = {
    "model_replacement": "Model\nreplacement",
    "normalized": "Normalized",
    "min_max": "Adaptive\nmin-max",
}

TRACE_LABELS = {
    "latency_cost_understatement": "Latency/cost",
    "reliability_inflation": "Reliability",
    "load_understatement": "Load",
    "delayed_telemetry": "Delayed",
    "collusion": "Collusion",
    "candidate_omission": "Candidate omission",
}


def configure_style() -> None:
    plt.rcParams.update(
        {
            # STIX supplies Times-compatible metrics; explicit Times font
            # files are applied to all text artists before export below.
            "font.family": "STIXGeneral",
            "font.serif": ["STIXGeneral"],
            "font.weight": "normal",
            "font.size": 8.5,
            "axes.titlesize": 8.5,
            "axes.labelsize": 8.5,
            "axes.labelweight": "normal",
            "axes.titleweight": "normal",
            "xtick.labelsize": 7.5,
            "ytick.labelsize": 7.5,
            "legend.fontsize": 7.5,
            "mathtext.fontset": "stix",
            "axes.linewidth": 0.65,
            "lines.linewidth": 1.1,
            "pdf.fonttype": 42,
            "ps.fonttype": 42,
        }
    )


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


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open("r", encoding="utf-8-sig", newline="") as stream:
        return list(csv.DictReader(stream))


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def save_figure(fig: plt.Figure, stem: str, width: float, height: float) -> None:
    if tuple(np.round(fig.get_size_inches(), 2)) != (width, height):
        raise ValueError(f"Unexpected final figure size for {stem}: {fig.get_size_inches()}")
    for directory in (ASSETS_CURRENT, ASSETS_PUBLIC):
        directory.mkdir(parents=True, exist_ok=True)
    pdf = ASSETS_CURRENT / f"{stem}.pdf"
    png = ASSETS_CURRENT / f"{stem}.png"
    apply_times_roman(fig)
    fig.savefig(pdf, bbox_inches="tight", pad_inches=0.04)
    fig.savefig(png, dpi=300, bbox_inches="tight", pad_inches=0.04)
    shutil.copyfile(pdf, ASSETS_PUBLIC / pdf.name)
    shutil.copyfile(png, ASSETS_PUBLIC / png.name)
    plt.close(fig)


def generate_figure_8() -> dict[str, object]:
    source = json.loads(TRACE_SOURCE.read_text(encoding="utf-8"))
    order = list(TRACE_LABELS)
    rows = [
        row
        for row in source["telemetryAttackSummary"]
        if row["policy"] == "charon" and row["target_provider"] == "layerzero"
    ]
    lookup = {row["condition"]: row for row in rows}
    if set(lookup) != set(order):
        raise ValueError(f"Unexpected Phase-7 perturbation set: {sorted(lookup)}")
    if any(int(lookup[item]["observations"]) != 240 for item in order):
        raise ValueError("Figure 8 expects 240 held observations per perturbation")

    utility = np.array([float(lookup[item]["mean_utility_delta"]) for item in order])
    choice = np.array(
        [100.0 * float(lookup[item]["attack_induced_choice_change_rate"]) for item in order]
    )
    y = np.arange(len(order))

    # A slightly wider canvas is intentionally used because tight bounding-box
    # export yields an approximately 3.5-inch one-column PDF.
    width, height = 3.70, 2.25
    fig, (ax0, ax1) = plt.subplots(
        1,
        2,
        figsize=(width, height),
        sharey=True,
        gridspec_kw={"width_ratios": [1.28, 1.0], "wspace": 0.34},
    )

    ax0.barh(y, utility, height=0.56, color=PINK, edgecolor="#A95287", linewidth=0.55)
    ax0.axvline(0, color="#4A4A4A", linewidth=0.75)
    # Values at or extremely near zero disappear behind the reference line at
    # print scale.  Draw a common colored edge marker for those rows without
    # assigning any artificial non-zero data width.
    for y_value, value in zip(y, utility):
        if abs(value) < 0.001:
            ax0.vlines(0, y_value - 0.28, y_value + 0.28, color=PINK, linewidth=1.15, zorder=4)
    ax0.set_xlim(-0.30, 0.02)
    ax0.set_xticks([-0.30, -0.20, -0.10, 0.00])
    ax0.set_yticks(y)
    ax0.set_yticklabels([TRACE_LABELS[item] for item in order])
    ax0.set_xlabel("Realized utility change")
    ax0.grid(axis="x", color="#C9D5E0", linewidth=0.55)
    ax0.set_axisbelow(True)
    ax0.text(-0.05, 1.04, "(a)", transform=ax0.transAxes, ha="left", va="bottom", fontweight="bold")

    bars = ax1.barh(y, choice, height=0.56, color="#E69F00", edgecolor=ORANGE, linewidth=0.55)
    ax1.set_xlim(0, 140)
    ax1.set_xticks([0, 50, 100])
    ax1.set_xlabel("Choice change (%)")
    ax1.grid(axis="x", color="#C9D5E0", linewidth=0.55)
    ax1.set_axisbelow(True)
    ax1.tick_params(axis="y", left=False, labelleft=False)
    ax1.text(-0.05, 1.04, "(b)", transform=ax1.transAxes, ha="left", va="bottom", fontweight="bold")
    for bar, value in zip(bars, choice):
        ax1.text(
            value + 2.2,
            bar.get_y() + bar.get_height() / 2,
            f"{value:.1f}".rstrip("0").rstrip("."),
            ha="left",
            va="center",
            fontsize=7.5,
            fontweight="normal",
        )

    ax0.invert_yaxis()
    fig.subplots_adjust(left=0.35, right=0.985, top=0.90, bottom=0.25)
    save_figure(fig, "fig_trace", width, height)
    return {
        "source": str(TRACE_SOURCE.relative_to(ROOT)),
        "sha256": sha256(TRACE_SOURCE),
        "conditions": order,
        "utilityDelta": utility.tolist(),
        "choiceChangePercent": choice.tolist(),
    }


def generate_figure_9() -> dict[str, object]:
    config = json.loads(AGGREGATION_CONFIG.read_text(encoding="utf-8"))
    run_dir = ROOT / "evidence" / config["output"]["folder"] / config["output"]["runId"]
    c5_dir = ROOT / config["c5"]["summaryRun"]
    b7_dir = ROOT / config["b7"]["summaryRun"]
    matrix_path = run_dir / "attack-operator-b9.csv"
    macro_path = c5_dir / "operator-primary-relay.csv"
    noniid_path = b7_dir / "regime-operator-primary-relay.csv"

    if sha256(macro_path) != config["c5"]["operatorCiSha256"]:
        raise ValueError("The canonical C5 operator-CI CSV hash does not match the frozen config")
    if sha256(noniid_path) != config["b7"]["regimeCiSha256"]:
        raise ValueError("The canonical B7 Non-IID CSV hash does not match the frozen config")

    matrix = read_csv(matrix_path)
    macro = read_csv(macro_path)
    noniid = read_csv(noniid_path)
    operators = config["c5"]["operators"]
    attacks = config["c5"]["attacks"]
    matrix_lookup = {(row["attack"], row["operator"]): row for row in matrix}
    values = np.array(
        [
            [100.0 * float(matrix_lookup[(attack, operator)]["estimate"]) for attack in attacks]
            for operator in operators
        ]
    )

    width, height = 7.15, 3.05
    fig = plt.figure(figsize=(width, height))
    grid = fig.add_gridspec(1, 3, width_ratios=[1.36, 1.08, 1.18], wspace=0.42)

    ax0 = fig.add_subplot(grid[0, 0])
    x_edges = np.arange(len(attacks) + 1) - 0.5
    y_edges = np.arange(len(operators) + 1) - 0.5
    image = ax0.pcolormesh(
        x_edges,
        y_edges,
        values,
        cmap="Blues",
        vmin=0,
        vmax=max(9.0, float(values.max())),
        shading="flat",
        edgecolors="none",
    )
    ax0.set_xlim(-0.5, len(attacks) - 0.5)
    ax0.set_ylim(len(operators) - 0.5, -0.5)
    ax0.set_xticks(range(len(attacks)))
    ax0.set_xticklabels([])
    # Place the three headers explicitly so the long first and middle labels
    # retain visible whitespace at the final two-column print width.
    for x_pos, attack in zip((0.13, 0.50, 0.87), attacks):
        ax0.text(
            x_pos,
            1.065,
            ATTACK_LABELS[attack],
            transform=ax0.transAxes,
            ha="center",
            va="bottom",
            fontsize=7.5,
        )
    ax0.set_yticks(range(len(operators)))
    ax0.set_yticklabels([OPERATOR_LABELS[item] for item in operators])
    ax0.tick_params(axis="x", top=True, bottom=False, labeltop=True, labelbottom=False, pad=2)
    ax0.text(-0.17, 1.23, "(a)", transform=ax0.transAxes, ha="left", va="bottom", fontweight="bold")
    for row_index, operator in enumerate(operators):
        for col_index, attack in enumerate(attacks):
            row = matrix_lookup[(attack, operator)]
            marker = "*" if row["paired_vs_fedavg"] == "LOWER" else "†" if row["paired_vs_fedavg"] == "HIGHER" else ""
            color = "white" if values[row_index, col_index] > 5.7 else "#17324D"
            ax0.text(
                col_index,
                row_index,
                f"{values[row_index, col_index]:.2f}{marker}",
                ha="center",
                va="center",
                color=color,
                fontsize=7.3,
            )
    colorbar = fig.colorbar(image, ax=ax0, orientation="horizontal", fraction=0.08, pad=0.16, aspect=28)
    colorbar.set_label("Disagreement at 9/30 Byzantine (%)", fontsize=7.5, labelpad=2)
    colorbar.ax.tick_params(labelsize=7.2, pad=1)
    colorbar.solids.set_rasterized(False)

    ax1 = fig.add_subplot(grid[0, 1])
    macro_lookup = {row["operator"]: row for row in macro}
    ypos = np.arange(len(operators))
    estimates = np.array([100.0 * float(macro_lookup[item]["estimate"]) for item in operators])
    low = np.array([100.0 * float(macro_lookup[item]["ci95Low"]) for item in operators])
    high = np.array([100.0 * float(macro_lookup[item]["ci95High"]) for item in operators])
    colors = [ORANGE if item == "fedavg" else BLUE if item == "weiszfeld_10" else GRAY for item in operators]
    for y_value, value, lo, hi, color in zip(ypos, estimates, low, high, colors):
        ax1.errorbar(
            value,
            y_value,
            xerr=[[value - lo], [hi - value]],
            fmt="o",
            color=color,
            ecolor=color,
            capsize=2.2,
            markersize=4.0,
            linewidth=0.9,
        )
    ax1.axvline(estimates[0], color=ORANGE, linestyle="--", linewidth=0.8, alpha=0.65)
    ax1.set_ylim(len(operators) - 0.5, -0.5)
    ax1.set_yticks(ypos)
    ax1.set_yticklabels([])
    ax1.set_xlabel("Macro disagreement (%)")
    ax1.grid(axis="x", color="#C9D5E0", linewidth=0.55)
    ax1.set_axisbelow(True)
    ax1.text(-0.14, 1.16, "(b)", transform=ax1.transAxes, ha="left", va="bottom", fontweight="bold")

    ax2 = fig.add_subplot(grid[0, 2])
    regimes = ["low", "current", "high"]
    x = np.array(config["b7"]["privateRoundCounts"])
    noniid_lookup = {(row["regime"], row["operator"]): row for row in noniid}
    styles = {
        "fedavg": (ORANGE, "s"),
        "weiszfeld_10": (BLUE, "o"),
        "multi_krum": (GREEN, "^"),
    }
    # Horizontal dodging separates overlapping confidence intervals while the
    # tick labels continue to identify the shared 4/20, 8/20 and 14/20 regimes.
    offsets = {"fedavg": -0.70, "weiszfeld_10": 0.0, "multi_krum": 0.70}
    for operator in config["b7"]["operators"]:
        rows = [noniid_lookup[(regime, operator)] for regime in regimes]
        estimate = np.array([100.0 * float(row["estimate"]) for row in rows])
        lo = np.array([100.0 * float(row["ci95Low"]) for row in rows])
        hi = np.array([100.0 * float(row["ci95High"]) for row in rows])
        color, marker = styles[operator]
        ax2.errorbar(
            x + offsets[operator],
            estimate,
            yerr=np.vstack([estimate - lo, hi - estimate]),
            fmt=marker,
            linestyle="none",
            color=color,
            markersize=4.0,
            capsize=2.1,
            linewidth=0.9,
            label=OPERATOR_LABELS[operator],
        )
    ax2.set_xticks(x)
    ax2.set_xticklabels([f"{value}/20" for value in x])
    ax2.set_xlim(2.9, 15.1)
    ax2.set_xlabel("Private Non-IID rounds")
    ax2.set_ylabel("Macro disagreement (%)")
    ax2.grid(color="#C9D5E0", linewidth=0.55)
    ax2.set_axisbelow(True)
    ax2.legend(
        frameon=False,
        loc="lower center",
        bbox_to_anchor=(0.56, 1.07),
        ncol=3,
        handletextpad=0.3,
        columnspacing=0.9,
        borderaxespad=0,
        fontsize=7.2,
    )
    ax2.text(-0.30, 1.18, "(c)", transform=ax2.transAxes, ha="left", va="bottom", fontweight="bold")

    fig.subplots_adjust(left=0.19, right=0.985, top=0.80, bottom=0.24)
    save_figure(fig, "fig_aggregation", width, height)
    return {
        "config": str(AGGREGATION_CONFIG.relative_to(ROOT)),
        "configSha256": sha256(AGGREGATION_CONFIG),
        "matrixSource": str(matrix_path.relative_to(ROOT)),
        "matrixSha256": sha256(matrix_path),
        "macroSource": str(macro_path.relative_to(ROOT)),
        "macroSha256": sha256(macro_path),
        "nonIidSource": str(noniid_path.relative_to(ROOT)),
        "nonIidSha256": sha256(noniid_path),
    }


def main() -> None:
    configure_style()
    figure_8 = generate_figure_8()
    figure_9 = generate_figure_9()
    manifest = {
        "schemaVersion": 1,
        "operation": "plot-only regeneration from frozen evidence",
        "figure8": figure_8,
        "figure9": figure_9,
    }
    manifest_path = ASSETS_CURRENT / "submission_figures_8_9_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {ASSETS_CURRENT / 'fig_trace.pdf'}")
    print(f"Wrote {ASSETS_CURRENT / 'fig_aggregation.pdf'}")
    print(f"Wrote {manifest_path}")


if __name__ == "__main__":
    main()
