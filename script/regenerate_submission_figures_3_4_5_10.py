#!/usr/bin/env python3
"""Plot-only typography refresh for submission Figures 3, 4, 5, and 10.

The script reads frozen evidence or already-audited plot tables.  It does not
train, evaluate, bootstrap, retune, or otherwise alter an experimental result.
Figures 3--5 are included at 0.8\textwidth in the manuscript, so their artwork
uses 10-pt labels and 9-pt ticks/legends; after the declared LaTeX scaling this
is approximately 8 pt and 7.1 pt.  Figure 10 is included at full text width and
uses 8-pt labels with 7-pt ticks/legend directly.
"""

from __future__ import annotations

import csv
import hashlib
import json
import shutil
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from matplotlib.font_manager import FontProperties
from matplotlib.text import Text


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "assets" / "typography_refresh"
CURRENT = ROOT / "assets" / "current"
PUBLIC = ROOT / "assets"
WINDOWS_FONTS = Path("C:/Windows/Fonts")

BLUE = "#0072B2"
SKY = "#56B4E9"
ORANGE = "#D55E00"
GREEN = "#009E73"
GRAY = "#6E6E6E"

FEDERATED = (
    ROOT
    / "evidence/review-phase11-charon-federated-training"
    / "intrinsic-four-final-charon-training-20seed-01"
)
METHOD_SOURCES = {
    "p1": ROOT / "evidence/review-intrinsic-four/intrinsic-four-action-comparison-pilot-01/gate.json",
    "p2": ROOT / "evidence/review-phase2-static-fairness/intrinsic-four-static-baseline-fairness-development-01/gate.json",
    "p3": ROOT / "evidence/review-phase3-causal-fairness/intrinsic-four-objective-matched-causal-development-01/gate.json",
}
CENTRAL_CURVES = ROOT / "assets/current/q1_centralized_training_stability.csv"
PERSISTENT_SWEEP = ROOT / "assets/current/q1_persistent_primary_sweep.csv"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def read_numeric_csv(path: Path) -> dict[str, np.ndarray]:
    """Read a numeric CSV while preserving empty cells as NaN."""
    with path.open(newline="", encoding="utf-8") as handle:
        rows = list(csv.DictReader(handle))
    if not rows:
        return {}
    return {
        key: np.asarray(
            [float(row[key]) if row[key].strip() else np.nan for row in rows],
            dtype=float,
        )
        for key in rows[0]
    }


def configure_style(*, scaled_by_latex: bool) -> None:
    # Figures 4--5 are reduced to 0.8 text width by LaTeX.  These artwork
    # sizes therefore leave labels comfortably above 7 pt after scaling.
    label_size = 10.5 if scaled_by_latex else 8.5
    tick_size = 9.5 if scaled_by_latex else 7.5
    plt.rcParams.update(
        {
            # STIX supplies Times-compatible layout metrics.  Before export,
            # every text artist is bound to the actual Windows Times face.
            "font.family": "STIXGeneral",
            "font.serif": ["STIXGeneral"],
            "font.weight": "normal",
            "font.size": label_size,
            "axes.titlesize": label_size,
            "axes.labelsize": label_size,
            "axes.labelweight": "normal",
            "axes.titleweight": "normal",
            "xtick.labelsize": tick_size,
            "ytick.labelsize": tick_size,
            "legend.fontsize": tick_size,
            "mathtext.fontset": "stix",
            "axes.linewidth": 0.7,
            "pdf.fonttype": 42,
            "ps.fonttype": 42,
        }
    )


def apply_times_roman(fig: plt.Figure) -> None:
    """Bind regular/bold/italic artists to explicit Times font files.

    The legacy Matplotlib cache on Windows resolves the Times family name to
    timesbd.ttf even for normal weight.  Explicit file binding prevents the
    accidental all-bold appearance while STIX continues to render mathematics.
    """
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


def save(fig: plt.Figure, stem: str) -> None:
    OUTPUT.mkdir(parents=True, exist_ok=True)
    CURRENT.mkdir(parents=True, exist_ok=True)
    PUBLIC.mkdir(parents=True, exist_ok=True)
    apply_times_roman(fig)
    pdf = OUTPUT / f"{stem}.pdf"
    png = OUTPUT / f"{stem}.png"
    fig.savefig(pdf, bbox_inches="tight", pad_inches=0.04, facecolor="white")
    fig.savefig(
        png,
        dpi=300,
        bbox_inches="tight",
        pad_inches=0.04,
        facecolor="white",
    )
    shutil.copyfile(pdf, CURRENT / pdf.name)
    shutil.copyfile(png, CURRENT / png.name)
    shutil.copyfile(pdf, PUBLIC / pdf.name)
    shutil.copyfile(png, PUBLIC / png.name)
    plt.close(fig)


def read_federation_rows(seed: int) -> list[dict[str, str]]:
    source = FEDERATED / f"algorithm-seed-{seed}" / "federation-rounds.csv"
    with source.open(newline="", encoding="utf-8") as stream:
        return list(csv.DictReader(stream))


def mean_ci(values: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    mean = values.mean(axis=0)
    sem = values.std(axis=0, ddof=1) / np.sqrt(values.shape[0])
    return mean, mean - 1.96 * sem, mean + 1.96 * sem


def figure_3() -> list[Path]:
    configure_style(scaled_by_latex=True)
    utility: list[list[float]] = []
    divergence: list[list[float]] = []
    updates: list[list[float]] = []
    sources: list[Path] = []
    for seed in range(7031, 7051):
        source = FEDERATED / f"algorithm-seed-{seed}" / "federation-rounds.csv"
        sources.append(source)
        data = read_federation_rows(seed)
        utility.append([float(row["mean_worker_utility"]) for row in data])
        divergence.append([float(row["mean_worker_model_rms_divergence"]) for row in data])
        updates.append([float(row["mean_cumulative_sac_updates"]) for row in data])
    arrays = [np.asarray(utility), np.asarray(divergence), np.asarray(updates)]
    rounds = np.arange(1, 21)

    fig, axes = plt.subplots(1, 3, figsize=(7.15, 2.35), constrained_layout=True)
    specs = [
        (arrays[0], "#2878B5", "Constrained utility"),
        (arrays[1], "#D97706", "Model RMS divergence"),
        (arrays[2], "#2A9D74", "Cumulative updates"),
    ]
    for index, (axis, (values, color, ylabel)) in enumerate(zip(axes, specs)):
        mean, low, high = mean_ci(values)
        axis.plot(rounds, mean, color=color, linewidth=1.45)
        axis.fill_between(rounds, low, high, color=color, alpha=0.19, linewidth=0)
        axis.set_title(f"({chr(97 + index)})", fontweight="bold", pad=5)
        axis.set_xlabel("Federation round")
        axis.set_ylabel(ylabel)
        axis.set_xticks([1, 5, 10, 15, 20])
        axis.grid(axis="y", alpha=0.25, linewidth=0.6)
        axis.spines["top"].set_visible(False)
        axis.spines["right"].set_visible(False)
    save(fig, "scenario5_intrinsic_four_federated_training")
    return sources


def load_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8-sig"))


def figure_4() -> list[Path]:
    configure_style(scaled_by_latex=True)
    gates = {name: load_json(path) for name, path in METHOD_SOURCES.items()}
    fig, axes = plt.subplots(
        1,
        3,
        figsize=(7.15, 3.00),
        gridspec_kw={"width_ratios": [1.20, 1.00, 1.65]},
    )

    p1 = gates["p1"]["utilityIntrinsicMinusCenteredFive"]
    axes[0].errorbar(
        p1["mean"],
        0,
        xerr=[[p1["mean"] - p1["low"]], [p1["high"] - p1["mean"]]],
        fmt="o",
        color=BLUE,
        markersize=5.2,
        capsize=3.2,
        linewidth=1.25,
    )
    axes[0].axvline(0, color="#222222", linewidth=0.8)
    axes[0].axvline(-0.003, color=ORANGE, linewidth=1.0, linestyle="--")
    axes[0].annotate(
        "NI margin",
        xy=(-0.003, 1.015),
        xycoords=("data", "axes fraction"),
        xytext=(-3, 0),
        textcoords="offset points",
        color=ORANGE,
        fontsize=9.5,
        ha="right",
        va="bottom",
        clip_on=False,
        zorder=10,
    )
    axes[0].set_yticks([0])
    axes[0].set_yticklabels(["Intrinsic 4D\n− redundant 5D"])
    axes[0].set_xlim(-0.0035, 0.0015)
    axes[0].set_xlabel("Constrained-utility difference")
    axes[0].set_title("(a)", fontweight="bold", pad=5)
    axes[0].grid(axis="x", alpha=0.25, linewidth=0.6)

    resolutions = gates["p2"]["resolution"]
    names = ["4", "2", "1", "Cont."]
    base = float(resolutions[0]["assessmentMeanConstrainedUtility"])
    gains = [float(row["assessmentMeanConstrainedUtility"]) - base for row in resolutions]
    axes[1].bar(names, np.asarray(gains) * 1000, color=[GRAY, SKY, BLUE, GREEN])
    axes[1].axhline(0, color="#222222", linewidth=0.8)
    axes[1].set_ylabel(r"Gain over step-4 static ($\times 10^{-3}$)")
    axes[1].set_xlabel("Search resolution (step)")
    axes[1].set_title("(b)", fontweight="bold", pad=5)
    axes[1].grid(axis="y", alpha=0.25, linewidth=0.6)
    axes[1].tick_params(axis="x", rotation=0, pad=3)

    policies = {row["policy"]: row for row in gates["p3"]["summaries"]}
    keys = ["continuous_static", "finite_causal_mpc", "objective_equal_transitions", "objective_equal_wall"]
    labels = ["Ref.\nstatic", "Fin.\nMPC", "Eq.\ntx.", "Eq.\ntime"]
    values = [float(policies[key]["constrainedUtility"]) for key in keys]
    axes[2].bar(labels, values, color=[GRAY, GREEN, BLUE, ORANGE])
    axes[2].tick_params(axis="x", rotation=0, pad=3)
    for label in axes[2].get_xticklabels():
        label.set_horizontalalignment("center")
    axes[2].set_ylabel("Mean constrained utility")
    axes[2].set_title("(c)", fontweight="bold", pad=5)
    axes[2].grid(axis="y", alpha=0.25, linewidth=0.6)

    for axis in axes:
        axis.spines["top"].set_visible(False)
        axis.spines["right"].set_visible(False)
    fig.subplots_adjust(left=0.13, right=0.995, bottom=0.30, top=0.87, wspace=0.88)
    save(fig, "q1_methods_evidence")
    return list(METHOD_SOURCES.values())


def figure_5() -> list[Path]:
    configure_style(scaled_by_latex=True)
    curves = read_numeric_csv(CENTRAL_CURVES)
    first_update = int(np.nanmin(curves["episode"][np.isfinite(curves["td_error_median"])]))
    fig, axes = plt.subplots(1, 3, figsize=(7.16, 2.45), constrained_layout=True)

    utility_mask = np.isfinite(curves["utility_median"])
    utility_x = curves["episode"][utility_mask]
    axes[0].fill_between(
        utility_x,
        curves["utility_p025"][utility_mask],
        curves["utility_p975"][utility_mask],
        color=SKY,
        alpha=0.22,
        linewidth=0,
    )
    axes[0].plot(utility_x, curves["utility_median"][utility_mask], color=BLUE, linewidth=1.3)
    axes[0].axvline(first_update, color="#777777", linewidth=0.8, linestyle="--")
    axes[0].set_xlabel("Training episode")
    axes[0].set_ylabel("Trailing 10-episode mean")

    td_mask = np.isfinite(curves["td_error_median"])
    td_x = curves["episode"][td_mask]
    axes[1].fill_between(td_x, curves["td_error_p025"][td_mask], curves["td_error_p975"][td_mask], color="#E69F00", alpha=0.22, linewidth=0)
    axes[1].plot(td_x, curves["td_error_median"][td_mask], color=ORANGE, linewidth=1.3)
    axes[1].axvline(first_update, color="#777777", linewidth=0.8, linestyle="--")
    axes[1].set_yscale("log")
    axes[1].set_xlabel("Training episode")
    axes[1].set_ylabel("Mean absolute TD error")

    alpha_mask = np.isfinite(curves["alpha_median"])
    alpha_x = curves["episode"][alpha_mask]
    axes[2].fill_between(alpha_x, curves["alpha_p025"][alpha_mask], curves["alpha_p975"][alpha_mask], color=GREEN, alpha=0.22, linewidth=0)
    axes[2].plot(alpha_x, curves["alpha_median"][alpha_mask], color=GREEN, linewidth=1.3)
    axes[2].axhline(0.1, color="#777777", linewidth=0.8, linestyle=":")
    axes[2].axvline(first_update, color="#777777", linewidth=0.8, linestyle="--")
    axes[2].set_xlabel("Training episode")
    axes[2].set_ylabel(r"Temperature $\alpha$")

    for index, axis in enumerate(axes):
        axis.set_title(f"({chr(97 + index)})", fontweight="bold", pad=5)
        axis.grid(True, alpha=0.2, linewidth=0.6)
    save(fig, "q1_centralized_training_stability")
    return [CENTRAL_CURVES]


def figure_10() -> list[Path]:
    configure_style(scaled_by_latex=False)
    with PERSISTENT_SWEEP.open(newline="", encoding="utf-8") as handle:
        table = list(csv.DictReader(handle))
    labels = {
        "fedavg": "FedAvg",
        "weiszfeld_10": "Weiszfeld-10",
        "published_ensemble": "Method-aligned ensemble",
    }
    colors = {"fedavg": ORANGE, "weiszfeld_10": BLUE, "published_ensemble": GREEN}
    fig, axes = plt.subplots(2, 2, figsize=(7.15, 4.35))
    for column, attack in enumerate(("normalized", "targeted_actor_bias")):
        for defense in labels:
            rows = sorted(
                (row for row in table if row["attack"] == attack and row["defense"] == defense),
                key=lambda row: float(row["byzantine_workers"]),
            )
            x = np.asarray([float(row["byzantine_workers"]) for row in rows])
            utility = np.asarray([float(row["utility_delta"]) for row in rows])
            utility_lcb = np.asarray([float(row["utility_lcb95"]) for row in rows])
            utility_ucb = np.asarray([float(row["utility_ucb95"]) for row in rows])
            axes[0, column].errorbar(
                x,
                utility,
                yerr=np.vstack([utility - utility_lcb, utility_ucb - utility]),
                marker="o",
                markersize=3.4,
                markeredgewidth=0.45,
                capsize=2.0,
                capthick=0.7,
                elinewidth=0.7,
                linewidth=0.85,
                color=colors[defense],
                label=labels[defense],
            )
            relay = np.asarray([float(row["relay_disagreement"]) for row in rows])
            relay_lcb = np.asarray([float(row["relay_lcb95"]) for row in rows])
            relay_ucb = np.asarray([float(row["relay_ucb95"]) for row in rows])
            axes[1, column].errorbar(
                x,
                relay,
                yerr=np.vstack([relay - relay_lcb, relay_ucb - relay]),
                marker="o",
                markersize=3.4,
                markeredgewidth=0.45,
                capsize=2.0,
                capthick=0.7,
                elinewidth=0.7,
                linewidth=0.85,
                color=colors[defense],
                label=labels[defense],
            )
        axes[0, column].axhline(0, color="#222222", linewidth=0.65)
        axes[0, column].set_title(f"({chr(97 + column)})", fontweight="bold", pad=5)
        axes[0, column].set_ylabel("Attacked minus clean utility" if column == 0 else "")
        axes[1, column].set_title(f"({chr(99 + column)})", fontweight="bold", pad=5)
        axes[1, column].set_ylabel("Relay-selection disagreement" if column == 0 else "")
        for axis in (axes[0, column], axes[1, column]):
            axis.set_xticks([3, 6, 9, 12])
            axis.set_xticklabels(["3/30", "6/30", "9/30", "12/30"])
            axis.set_xlabel("Byzantine workers")
            axis.grid(alpha=0.23, linewidth=0.6)
            axis.spines["top"].set_visible(False)
            axis.spines["right"].set_visible(False)
    handles, legend_labels = axes[0, 0].get_legend_handles_labels()
    fig.legend(
        handles,
        legend_labels,
        loc="upper center",
        bbox_to_anchor=(0.5, 0.995),
        ncol=3,
        frameon=False,
        handlelength=2.2,
        columnspacing=1.6,
    )
    fig.tight_layout(rect=(0, 0, 1, 0.93), pad=0.5, w_pad=0.8, h_pad=0.7)
    save(fig, "q1_persistent_feedback_robustness")
    return [PERSISTENT_SWEEP]


def main() -> None:
    all_sources = figure_3() + figure_4() + figure_5() + figure_10()
    manifest = {
        "schemaVersion": 1,
        "operation": "typography-only regeneration from frozen evidence",
        "trainingOrEvaluationPerformed": False,
        "finalPrintTypography": {
            "figures3To5LatexWidth": "0.8\\textwidth",
            "figures3To5ArtworkLabelsPt": 10.5,
            "figures3To5ArtworkTicksPt": 9.5,
            "figures3To5ApproxFinalLabelsPt": 8.4,
            "figures3To5ApproxFinalTicksPt": 7.6,
            "figure10LabelsPt": 8.5,
            "figure10TicksAndLegendPt": 7.5,
        },
        "sources": [
            {"path": str(path.relative_to(ROOT)).replace("\\", "/"), "sha256": sha256(path)}
            for path in all_sources
        ],
        "outputs": [
            "scenario5_intrinsic_four_federated_training.pdf",
            "q1_methods_evidence.pdf",
            "q1_centralized_training_stability.pdf",
            "q1_persistent_feedback_robustness.pdf",
        ],
    }
    (OUTPUT / "typography_refresh_manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Wrote four refreshed vector figures under {OUTPUT}")


if __name__ == "__main__":
    main()
