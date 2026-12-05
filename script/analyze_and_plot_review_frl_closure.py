#!/usr/bin/env python3
"""Audit and render the frozen persistent-feedback / robust-FRL closure evidence."""
from __future__ import annotations

import json
import shutil
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
PERSISTENT = ROOT / "evidence" / "review-frl-persistent-closure-evaluation" / "intrinsic-four-persistent-frl-closure-gate-01"
BYZPG = ROOT / "evidence" / "review-frl-byzpg-port-evaluation" / "intrinsic-four-byzpg-port-held-gate-01"
OUT = ROOT / "assets" / "current"
PUBLIC = ROOT / "assets"
REPORT = ROOT / "REVIEW_FRL_BASELINE_PERSISTENT_CLOSURE_RESULTS.md"
TABLES_MD = OUT / "q1_fr_baseline_closure_tables.md"
PNG_DPI = 300
BOOTSTRAP = 20_000

COLORS = {
    "fedavg": "#D55E00",
    "weiszfeld_10": "#0072B2",
    "published_ensemble": "#009E73",
}
LABELS = {
    "fedavg": "FedAvg",
    "weiszfeld_10": "Weiszfeld-10",
    "published_ensemble": "Method-aligned ensemble",
}


def read_json(path: Path):
    with path.open("r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def save_figure(fig: plt.Figure, stem: str) -> list[str]:
    OUT.mkdir(parents=True, exist_ok=True)
    paths: list[str] = []
    for suffix in ("png", "pdf"):
        target = OUT / f"{stem}.{suffix}"
        fig.savefig(target, dpi=PNG_DPI if suffix == "png" else None, bbox_inches="tight", facecolor="white")
        alias = PUBLIC / target.name
        shutil.copyfile(target, alias)
        paths.extend([target.relative_to(ROOT).as_posix(), alias.relative_to(ROOT).as_posix()])
    plt.close(fig)
    return paths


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
        "axes.spines.top": False,
        "axes.spines.right": False,
        "pdf.fonttype": 42,
    })


def check_evidence(pgate: dict, praw: pd.DataFrame, bgate: dict, braw: pd.DataFrame) -> None:
    if pgate["rows"] != 9180 or len(praw) != 9180 or len(pgate["summaries"]) != 45:
        raise RuntimeError("Persistent closure dimensions changed")
    if bgate["rows"] != 1800 or len(braw) != 1800 or len(bgate["summaries"]) != 6:
        raise RuntimeError("ByzPG held dimensions changed")
    expected_eval = set(range(7251, 7261))
    if set(praw.evaluation_seed.unique()) != expected_eval or set(braw.evaluation_seed.unique()) != expected_eval:
        raise RuntimeError("Held evaluation seed firewall changed")
    counts = praw.groupby("condition").size()
    if sorted(counts.unique().tolist()) != [60, 300] or int((counts == 300).sum()) != 27:
        raise RuntimeError("Persistent primary/diagnostic row allocation changed")
    if set(braw.groupby(["variant", "condition"]).size().unique()) != {300}:
        raise RuntimeError("ByzPG arm allocation changed")
    if bgate.get("exactByzpg") is not False or bgate.get("authorValidated") is not False:
        raise RuntimeError("ByzPG scope firewall changed")


def summary_frame(gate: dict) -> pd.DataFrame:
    return pd.DataFrame(gate["summaries"])


def hierarchical_bootstrap(rows: pd.DataFrame, field: str, seed: int) -> tuple[float, float, float]:
    grouped = rows.groupby(["training_seed", "evaluation_seed"], sort=True)[field].mean()
    training = sorted(rows.training_seed.unique())
    evaluation = sorted(rows.evaluation_seed.unique())
    matrix = np.array([[grouped.loc[(t, e)] for e in evaluation] for t in training], dtype=float)
    rng = np.random.default_rng(seed)
    draws = np.empty(BOOTSTRAP)
    for index in range(BOOTSTRAP):
        ti = rng.integers(0, len(training), len(training))
        ei = rng.integers(0, len(evaluation), len(evaluation))
        draws[index] = matrix[np.ix_(ti, ei)].mean()
    return float(matrix.mean()), float(np.quantile(draws, .025)), float(np.quantile(draws, .975))


def primary_sweep(psummary: pd.DataFrame) -> pd.DataFrame:
    rows = psummary[psummary.role == "primary_corruption_sweep"].copy()
    output = pd.DataFrame({
        "defense": rows.defense,
        "attack": rows.attack,
        "byzantine_workers": rows.byzantine_workers.astype(int),
        "corruption_fraction": rows.byzantine_workers.astype(float) / 30,
        "utility_delta": rows.mean_constrained_utility_delta,
        "utility_lcb95": rows.lcb95_constrained_utility_delta,
        "utility_ucb95": rows.ucb95_constrained_utility_delta,
        "attacked_utility": rows.mean_attacked_constrained_utility,
        "violation_delta": rows.mean_operational_violation_delta,
        "violation_lcb95": rows.lcb95_operational_violation_delta,
        "violation_ucb95": rows.ucb95_operational_violation_delta,
        "relay_disagreement": rows.mean_relay_selection_disagreement,
        "relay_lcb95": rows.lcb95_relay_selection_disagreement,
        "relay_ucb95": rows.ucb95_relay_selection_disagreement,
    })
    return output.sort_values(["attack", "defense", "byzantine_workers"]).reset_index(drop=True)


def clean_retention(praw: pd.DataFrame) -> pd.DataFrame:
    key = ["training_seed", "evaluation_seed", "relay_profile", "schedule_family"]
    clean = praw[praw.attack == "clean"].copy()
    baseline = clean[clean.defense == "fedavg"][key + ["clean_constrained_utility", "clean_operational_violation"]]
    output = []
    for defense in ("weiszfeld_10", "published_ensemble"):
        candidate = clean[clean.defense == defense][key + ["clean_constrained_utility", "clean_operational_violation"]]
        paired = candidate.merge(baseline, on=key, suffixes=("_candidate", "_fedavg"), validate="one_to_one")
        paired["utility_difference"] = paired.clean_constrained_utility_candidate - paired.clean_constrained_utility_fedavg
        paired["violation_difference"] = paired.clean_operational_violation_candidate - paired.clean_operational_violation_fedavg
        u = hierarchical_bootstrap(paired, "utility_difference", 700 + len(output))
        v = hierarchical_bootstrap(paired, "violation_difference", 800 + len(output))
        output.append({"comparison": f"{LABELS[defense]} minus FedAvg", "utility_difference": u[0],
            "utility_lcb95": u[1], "utility_ucb95": u[2], "violation_difference": v[0],
            "violation_lcb95": v[1], "violation_ucb95": v[2], "paired_cells": len(paired)})
    return pd.DataFrame(output)


def diagnostic_table(praw: pd.DataFrame) -> pd.DataFrame:
    rows = praw[praw.training_seed == 7201].copy()
    records = []
    for defense in LABELS:
        primary = rows[rows.condition == f"{defense}__normalized_b9__persistent"]
        variants = [
            ("timing", "persistent", primary),
            ("timing", "late onset", rows[rows.condition == f"{defense}__normalized_b9__late_onset"]),
            ("timing", "intermittent", rows[rows.condition == f"{defense}__normalized_b9__intermittent"]),
            ("Non-IID", "low", rows[rows.condition == f"{defense}__normalized_b9__noniid_low"]),
            ("Non-IID", "current", primary),
            ("Non-IID", "high", rows[rows.condition == f"{defense}__normalized_b9__noniid_high"]),
            ("participation", "100%", primary),
            ("participation", "70%", rows[rows.condition == f"{defense}__normalized_b9__participation_70"]),
            ("local episodes", "1", primary),
            ("local episodes", "3", rows[rows.condition == f"{defense}__normalized_b9__local_episodes_3"]),
        ]
        for factor, level, frame in variants:
            if len(frame) != 60:
                raise RuntimeError(f"Missing diagnostic cell: {defense}/{factor}/{level}")
            records.append({"defense": defense, "factor": factor, "level": level,
                "utility_delta": frame.constrained_utility_delta.mean(),
                "violation_delta": frame.operational_violation_delta.mean(),
                "relay_disagreement": frame.relay_selection_disagreement.mean(),
                "training_seeds": 1, "evaluation_seeds": frame.evaluation_seed.nunique(), "scope": "descriptive"})
    return pd.DataFrame(records)


def byzpg_table(bsummary: pd.DataFrame) -> pd.DataFrame:
    attacked = bsummary[bsummary.condition != "clean"].copy()
    return pd.DataFrame({
        "variant": attacked.variant,
        "attack": attacked.condition,
        "utility_delta": attacked.mean_constrained_utility_delta,
        "utility_lcb95": attacked.lcb95_constrained_utility_delta,
        "utility_ucb95": attacked.ucb95_constrained_utility_delta,
        "attacked_utility": attacked.mean_attacked_constrained_utility,
        "violation_delta": attacked.mean_operational_violation_delta,
        "relay_disagreement": attacked.mean_relay_selection_disagreement,
        "exact_or_author_validated": False,
        "scope": "faithful CHARON-domain port",
    }).sort_values(["attack", "variant"]).reset_index(drop=True)


def plot_persistent_sweep(table: pd.DataFrame) -> list[str]:
    configure_style()
    fig, axes = plt.subplots(2, 2, figsize=(7.15, 4.35))
    line_width = 0.85
    error_line_width = 0.70
    marker_size = 3.4
    marker_edge_width = 0.45
    cap_size = 2.0
    cap_thickness = 0.70
    attack_titles = {"normalized": "Normalized model poisoning", "targeted_actor_bias": "Targeted actor-bias poisoning"}
    for column, attack in enumerate(("normalized", "targeted_actor_bias")):
        subset = table[table.attack == attack]
        for defense in LABELS:
            rows = subset[subset.defense == defense].sort_values("byzantine_workers")
            x = rows.byzantine_workers.to_numpy(dtype=float)
            utility = rows.utility_delta.to_numpy(dtype=float)
            axes[0, column].errorbar(x, utility,
                yerr=np.vstack([utility - rows.utility_lcb95, rows.utility_ucb95 - utility]),
                marker="o", markersize=marker_size, markeredgewidth=marker_edge_width,
                capsize=cap_size, capthick=cap_thickness, elinewidth=error_line_width,
                linewidth=line_width, color=COLORS[defense], label=LABELS[defense])
            relay = rows.relay_disagreement.to_numpy(dtype=float)
            axes[1, column].errorbar(x, relay,
                yerr=np.vstack([relay - rows.relay_lcb95, rows.relay_ucb95 - relay]),
                marker="o", markersize=marker_size, markeredgewidth=marker_edge_width,
                capsize=cap_size, capthick=cap_thickness, elinewidth=error_line_width,
                linewidth=line_width, color=COLORS[defense], label=LABELS[defense])
        axes[0, column].axhline(0, color="#222222", linewidth=.65)
        axes[0, column].set_title(f"({chr(97 + column)})", fontweight="bold")
        axes[0, column].set_ylabel("Attacked minus clean utility" if column == 0 else "")
        axes[1, column].set_title(f"({chr(99 + column)})", fontweight="bold")
        axes[1, column].set_ylabel("Relay-selection disagreement" if column == 0 else "")
        for axis in (axes[0, column], axes[1, column]):
            axis.set_xticks([3, 6, 9, 12], ["3/30", "6/30", "9/30", "12/30"])
            axis.set_xlabel("Byzantine workers")
            axis.grid(alpha=.23)
    handles, labels = axes[0, 0].get_legend_handles_labels()
    fig.legend(handles, labels, loc="upper center", bbox_to_anchor=(.5, .995), ncol=3, frameon=False)
    fig.tight_layout(rect=(0, 0, 1, .93), pad=0.5, w_pad=0.8, h_pad=0.6)
    return save_figure(fig, "q1_persistent_feedback_robustness")


def plot_byzpg(table: pd.DataFrame) -> list[str]:
    configure_style()
    labels = []
    for row in table.itertuples():
        variant = "Authors constants" if row.variant == "authors_constants_extended_budget" else "Transition aligned"
        attack = "Normalized" if row.attack == "normalized_b9" else "Targeted bias"
        labels.append(f"{attack} — {variant}")
    means = table.utility_delta.to_numpy(dtype=float)
    lows = table.utility_lcb95.to_numpy(dtype=float); highs = table.utility_ucb95.to_numpy(dtype=float)
    y = np.arange(len(table))
    fig, ax = plt.subplots(figsize=(8.6, 3.7), constrained_layout=True)
    colors = ["#0072B2" if "normalized" in attack else "#D55E00" for attack in table.attack]
    for index in range(len(table)):
        ax.errorbar(means[index], y[index], xerr=[[means[index] - lows[index]], [highs[index] - means[index]]],
                    fmt="o", capsize=4, markersize=6, color=colors[index], linewidth=1.7)
    ax.axvline(0, color="#222222", linewidth=1)
    ax.set_yticks(y, labels); ax.invert_yaxis(); ax.set_xlabel("Attacked minus clean constrained utility")
    ax.grid(axis="x", alpha=.25)
    ax.set_title("Held-workload sensitivity of the faithful ByzPG control-flow port", fontweight="bold")
    fig.text(.5, -.03, "95% hierarchical bootstrap intervals; CHARON-domain port, not an exact or author-validated ByzPG/DecByzPG reproduction.",
             ha="center", fontsize=8.1, color="#4d5966")
    return save_figure(fig, "q1_byzpg_faithful_port_held")


def markdown_table(frame: pd.DataFrame, digits: int = 6) -> str:
    display = frame.copy()
    for column in display.select_dtypes(include=["float"]).columns:
        display[column] = display[column].map(lambda value: f"{value:.{digits}f}")
    columns = list(display.columns)
    lines = ["| " + " | ".join(columns) + " |", "| " + " | ".join(["---"] * len(columns)) + " |"]
    for row in display.itertuples(index=False, name=None):
        lines.append("| " + " | ".join(str(value) for value in row) + " |")
    return "\n".join(lines)


def main() -> None:
    pgate = read_json(PERSISTENT / "gate.json"); bgate = read_json(BYZPG / "gate.json")
    praw = pd.read_csv(PERSISTENT / "paired-held-evaluation.csv")
    braw = pd.read_csv(BYZPG / "paired-held-evaluation.csv")
    check_evidence(pgate, praw, bgate, braw)
    psummary = summary_frame(pgate); bsummary = summary_frame(bgate)
    sweep = primary_sweep(psummary); clean = clean_retention(praw); diagnostics = diagnostic_table(praw); byzpg = byzpg_table(bsummary)
    OUT.mkdir(parents=True, exist_ok=True)
    tables = {
        "q1_persistent_primary_sweep.csv": sweep,
        "q1_persistent_clean_retention.csv": clean,
        "q1_persistent_diagnostics.csv": diagnostics,
        "q1_byzpg_port_held.csv": byzpg,
    }
    for name, frame in tables.items():
        frame.to_csv(OUT / name, index=False); shutil.copyfile(OUT / name, PUBLIC / name)
    figures = plot_persistent_sweep(sweep) + plot_byzpg(byzpg)
    b9 = sweep[sweep.byzantine_workers == 9][["defense", "attack", "utility_delta", "utility_lcb95",
        "utility_ucb95", "violation_delta", "relay_disagreement"]]
    report = f"""# Persistent-feedback robust-FRL closure results

Generated from frozen evidence only; no training, tuning, protected validation seed, or final seed was rerun.

## Integrity

- Persistent campaign: **9,180 paired rows**, 45 conditions, 5 training seeds for 27 primary conditions, 1 diagnostic seed for 18 sensitivity conditions, and held evaluation seeds 7251--7260.
- Faithful ByzPG port: **1,800 paired rows**, 2 variants x 3 conditions x 5 training seeds x 10 held evaluation seeds x 6 workload cells.
- Common workload namespace: `REVIEW_FRL_CLOSURE_V1:HELD`.
- Persistent poisoning is broadcast into subsequent rounds; it is not a terminal-tensor-only intervention.

## Primary 9/30 result

{markdown_table(b9)}

The identical FedAvg targeted-attack endpoint from 3/30 through 12/30 is a measured saturation effect, not duplicated evidence: the four frozen actor hashes differ, while every attacked policy reaches target cosine/alignment 1.0 and therefore induces the same deterministic held-workload behavior.

## Clean retention relative to FedAvg

{markdown_table(clean)}

## Diagnostic sensitivities

These are descriptive single-training-seed sensitivities and must not be promoted to multiseed inferential claims.

{markdown_table(diagnostics)}

## Faithful ByzPG held evaluation

{markdown_table(byzpg)}

## Figures

- `assets/current/q1_persistent_feedback_robustness.png` / `.pdf`: recommended main or robustness figure.
- `assets/current/q1_byzpg_faithful_port_held.png` / `.pdf`: supplementary figure; keep the scope qualifier in its caption.
- Timing, Non-IID, participation, local-episode, and clean-retention results are **TABLE_RECOMMENDED**.

## Claim boundaries

Supports: empirical robustness under persistent Normalized and targeted actor-bias poisoning at 3/30, 6/30, 9/30, and 12/30 workers, plus named descriptive sensitivities.

Does **not** support: a formal training guarantee, universal Byzantine robustness, theorem transfer from the 2025 ensemble paper, or an exact/author-validated continuous-action ByzPG/DecByzPG reproduction. The native upstream CartPole executions establish code provenance only.
"""
    REPORT.write_text(report, encoding="utf-8")
    tables_markdown = f"""# Robust-FRL closure tables

## Primary corruption sweep

{markdown_table(sweep)}

## Clean retention

{markdown_table(clean)}

## Descriptive sensitivity diagnostics

{markdown_table(diagnostics)}

## Faithful ByzPG-port held results

{markdown_table(byzpg)}
"""
    TABLES_MD.write_text(tables_markdown, encoding="utf-8")
    shutil.copyfile(TABLES_MD, PUBLIC / TABLES_MD.name)
    manifest = {"schemaVersion": 1, "persistentRows": len(praw), "byzpgRows": len(braw),
        "persistentConditions": len(psummary), "byzpgArms": len(bsummary), "bootstrapReplicates": BOOTSTRAP,
        "tables": list(tables) + [TABLES_MD.name], "figures": figures, "report": REPORT.relative_to(ROOT).as_posix(),
        "claimBoundary": "Named empirical scopes only; ByzPG port is not exact or author-validated."}
    (OUT / "q1_fr_baseline_closure_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    shutil.copyfile(OUT / "q1_fr_baseline_closure_manifest.json", PUBLIC / "q1_fr_baseline_closure_manifest.json")
    print(f"FRL closure tables, figures, and report written under {OUT} and {REPORT}")


if __name__ == "__main__":
    main()
