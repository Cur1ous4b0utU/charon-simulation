#!/usr/bin/env python3
"""Build the fail-closed CHARON V2.9.4 result package and publication figures.

This script intentionally consumes only the canonical evidence paths declared
below.  Historical DQN, FedAvg, VDF, and superseded SAC development runs are
not eligible inputs.
"""

from __future__ import annotations

import csv
import hashlib
import json
import math
import zipfile
from pathlib import Path

import matplotlib.pyplot as plt
import matplotlib as mpl
import numpy as np
import pandas as pd
from matplotlib.ticker import ScalarFormatter


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "metrics" / "publication_canonical_v294"
ASSETS = ROOT / "assets"
RNG = np.random.default_rng(20260802)

INPUTS = {
    "scenario1_report": ROOT / "evidence/scenario1-secondary/scenario1-secondary-protocol-baselines-01/report.json",
    "scenario1_charon": ROOT / "evidence/scenario1-secondary/scenario1-secondary-protocol-baselines-01/charon-cell-results.csv",
    "scenario1_baselines": ROOT / "evidence/scenario1-secondary/scenario1-secondary-protocol-baselines-01/baseline-cell-results.csv",
    "scenario1_final": ROOT / "evidence/scenario1-v291/v294-locked-final-evaluation-01/gate.json",
    "scenario1_final_paired_cells": ROOT / "evidence/scenario1-v291/v294-locked-final-evaluation-01/paired-cell-results.csv",
    "scenario1_final_comparator_cells": ROOT / "evidence/scenario1-v291/v294-locked-final-evaluation-01/comparator-cell-results.csv",
    "scenario1_final_profile_schedule": ROOT / "evidence/scenario1-v291/v294-locked-final-evaluation-01/profile-schedule-summary.csv",
    "scenario2_summary": ROOT / "evidence/scenario2/scenario2-negative-canonical-01/scenario2_summary.json",
    "scenario2_cases": ROOT / "evidence/scenario2/scenario2-negative-canonical-01/scenario2_negative_tests.csv",
    "scenario3_local": ROOT / "evidence/scenario3/scenario3-geometric-median-fraud-proof-canonical-01/summary.json",
    "scenario3_local_trials": ROOT / "evidence/scenario3/scenario3-geometric-median-fraud-proof-canonical-01/trials.csv",
    "scenario3_testnet": ROOT / "evidence/scenario3/scenario3-geometric-median-testnet-canonical-01/manifest.json",
    "scenario3_testnet_receipts": ROOT / "evidence/scenario3/scenario3-geometric-median-testnet-canonical-01/transaction_receipts.csv",
    "scenario4_analysis": ROOT / "evidence/scenario4-paired/scenario4-paired-canonical-01/scenario4_paired_analysis.json",
    "scenario4_aggregate": ROOT / "evidence/scenario4-paired/scenario4-paired-canonical-01/scenario4_paired_aggregate.csv",
}

TRAIN_ROOT = ROOT / "evidence/scenario5-v291/v292-byzantine-robustness-training-development-01"
CONDITIONS = ["clean", "sign_flip", "model_replacement", "alie"]
SEEDS = [351, 352, 353, 354, 355]

COLORS = {
    "CHARON": "#0072B2",
    "ACHERON": "#D55E00",
    "LayerZero": "#009E73",
    "zkBridge": "#CC79A7",
    "Dual loop": "#0072B2",
    "Single loop": "#D55E00",
    "Clean": "#0072B2",
    "Sign flip": "#E69F00",
    "Model replacement": "#D55E00",
    "ALIE": "#CC79A7",
}


def read_json(path: Path):
    with path.open("r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def require_inputs():
    missing = [str(path) for path in INPUTS.values() if not path.is_file()]
    for condition in CONDITIONS:
        for seed in SEEDS:
            path = TRAIN_ROOT / condition / f"algorithm-seed-{seed}" / "federation-rounds.csv"
            INPUTS[f"scenario5_{condition}_{seed}"] = path
            if not path.is_file():
                missing.append(str(path))
    if missing:
        raise SystemExit("Canonical publication inputs are incomplete:\n- " + "\n- ".join(missing))


def bootstrap_mean(values, samples=10000):
    values = np.asarray(values, dtype=float)
    values = values[np.isfinite(values)]
    if len(values) == 0:
        return math.nan, math.nan, math.nan
    means = np.empty(samples, dtype=float)
    batch = 1000
    for start in range(0, samples, batch):
        count = min(batch, samples - start)
        means[start : start + count] = RNG.choice(values, size=(count, len(values)), replace=True).mean(axis=1)
    return float(values.mean()), float(np.quantile(means, 0.025)), float(np.quantile(means, 0.975))


def style():
    mpl.rcParams["pdf.fonttype"] = 42
    mpl.rcParams["ps.fonttype"] = 42
    plt.rcParams.update({
        "font.family": "DejaVu Sans",
        "font.size": 9,
        "axes.titlesize": 10,
        "axes.labelsize": 9,
        "legend.fontsize": 8,
        "xtick.labelsize": 8,
        "ytick.labelsize": 8,
        "axes.spines.top": False,
        "axes.spines.right": False,
        "axes.grid": True,
        "grid.alpha": 0.22,
        "grid.linewidth": 0.6,
        "figure.dpi": 120,
        "savefig.dpi": 300,
    })


def save_figure(fig, stem):
    fig.tight_layout()
    for suffix in ("png", "pdf"):
        fig.savefig(ASSETS / f"{stem}.{suffix}", bbox_inches="tight")
    plt.close(fig)


def add_row(rows, scenario, metric, group, n, mean, low=None, high=None, provenance=""):
    rows.append({
        "scenario": scenario,
        "metric": metric,
        "group": group,
        "n": n,
        "mean": mean,
        "ci95_low": low,
        "ci95_high": high,
        "provenance": provenance,
    })


def scenario1(rows, results):
    report = read_json(INPUTS["scenario1_report"])
    final = read_json(INPUTS["scenario1_final"])
    charon = pd.read_csv(INPUTS["scenario1_charon"])
    baselines = pd.read_csv(INPUTS["scenario1_baselines"])
    charon_cells = charon.groupby("cell_key", as_index=False).agg(
        constrained_utility=("constrained_utility", "mean"),
        p95_e2e_ms=("p95_e2e_ms", "mean"),
        success_rate=("success_rate", "mean"),
        mean_cost_gwei=("mean_cost_gwei", "mean"),
    )
    charon_cells["policy"] = "CHARON"
    all_cells = pd.concat([charon_cells, baselines], ignore_index=True, sort=False)
    rename = {
        "LayerZero-inspired (simulation)": "LayerZero",
        "zkBridge-inspired (simulation)": "zkBridge",
    }
    all_cells["display"] = all_cells.policy.replace(rename)
    order = ["CHARON", "ACHERON", "LayerZero", "zkBridge"]

    fig, axes = plt.subplots(1, 2, figsize=(7.15, 3.25))
    stats = []
    for policy in order:
        values = all_cells.loc[all_cells.display == policy, "constrained_utility"]
        mean, low, high = bootstrap_mean(values)
        stats.append((policy, mean, low, high))
        add_row(rows, 1, "mean constrained utility", policy, len(values), mean, low, high,
                "SYNTHETIC_COMMON_ROUTING_WORKLOAD")
    # Panel (a): the primary, one-time locked final comparison (seeds 41--60).
    primary_order = ["Static ACHERON", "Causal MPC", "Periodic DAO", "Event DAO"]
    primary_keys = ["clean_vs_retuned_static", "clean_vs_causal_mpc", "clean_vs_periodic_dao", "clean_vs_event_dao"]
    primary = [final["bootstraps"][key] for key in primary_keys]
    py = np.arange(len(primary_order))
    pmeans = np.array([item["mean"] for item in primary])
    plows = np.array([item["low"] for item in primary])
    phighs = np.array([item["high"] for item in primary])
    axes[0].axvline(0, color="black", lw=0.8)
    axes[0].errorbar(pmeans, py, xerr=[pmeans - plows, phighs - pmeans], fmt="o",
                     color=COLORS["CHARON"], capsize=3)
    axes[0].set_yticks(py, primary_order)
    axes[0].invert_yaxis()
    axes[0].set_xlabel("Paired utility difference (CHARON - comparator)")
    axes[0].set_title("(a) Primary locked final (seeds 41-60)")
    for label, item in zip(primary_order, primary):
        add_row(rows, 1, "primary paired constrained-utility difference", f"CHARON - {label}", 120,
                item["mean"], item["low"], item["high"], "LOCKED_ONE_TIME_FINAL_EVALUATION")

    # Panel (b): deliberately labelled secondary protocol abstractions.
    x = np.arange(len(order))
    means = np.array([item[1] for item in stats])
    secondary_labels = ["CHARON", "ACHERON", "LZ-inspired\n(sim.)", "zkB-inspired\n(sim.)"]
    axes[1].bar(x, means, color=[COLORS[p] for p in order], width=0.68)
    axes[1].set_xticks(x, secondary_labels, rotation=0, ha="center")
    axes[1].tick_params(axis="x", labelsize=7)
    axes[1].set_ylabel("Mean constrained utility")
    axes[1].set_title("(b) Secondary simulation (seeds 81-100)")

    delta_order = ["ACHERON", "LayerZero", "zkBridge"]
    delta_keys = {
        "ACHERON": "CHARON_minus_ACHERON",
        "LayerZero": "CHARON_minus_LayerZero-inspired (simulation)",
        "zkBridge": "CHARON_minus_zkBridge-inspired (simulation)",
    }
    deltas = [report["pairedTwoWayBootstrap95"][delta_keys[p]] for p in delta_order]
    for policy, datum in zip(delta_order, deltas):
        add_row(rows, 1, "paired constrained-utility difference", f"CHARON - {policy}", 120,
                datum["mean"], datum["low"], datum["high"], "SYNTHETIC_COMMON_ROUTING_WORKLOAD")
    save_figure(fig, "scenario1_four_policy_comparison")
    results["scenario1"] = {
        "canonical_final_decision": final["decision"],
        "policy_summary": report["policySummary"],
        "paired_differences": report["pairedTwoWayBootstrap95"],
        "claim_boundary": report["limitation"],
    }


def scenario2(rows, results):
    summary = read_json(INPUTS["scenario2_summary"])
    cases = pd.read_csv(INPUTS["scenario2_cases"])
    cases["stage"] = cases["rejectionStage"].fillna("accepted").replace("", "accepted")
    counts = cases.groupby("stage").size().sort_values(ascending=False)
    medians = cases.groupby("stage")["elapsedMs"].median().reindex(counts.index)
    labels = [item.replace("_", " ").title() for item in counts.index]
    fig, axes = plt.subplots(1, 2, figsize=(7.15, 3.15))
    axes[0].bar(np.arange(len(counts)), counts.values, color="#56B4E9")
    axes[0].set_xticks(np.arange(len(counts)), labels, rotation=25, ha="right")
    axes[0].set_ylabel("Test cases")
    axes[0].set_title(f"(a) Statement-boundary coverage ({summary['passed']}/{summary['total']} passed)")
    axes[1].bar(np.arange(len(medians)), medians.values, color="#009E73")
    axes[1].set_xticks(np.arange(len(medians)), labels, rotation=25, ha="right")
    axes[1].set_yscale("log")
    axes[1].set_ylabel("Median check time (ms, log scale)")
    axes[1].set_title("(b) Local replay check cost")
    for stage in counts.index:
        add_row(rows, 2, "negative tests", stage, int(counts[stage]), int(counts[stage]), provenance=summary["provenance"])
    save_figure(fig, "scenario2_negative_security_tests")
    results["scenario2"] = summary


def scenario3(rows, results):
    local = read_json(INPUTS["scenario3_local"])
    testnet = read_json(INPUTS["scenario3_testnet"])
    types = ["initial", "distance", "inverse", "coordinate"]
    labels = ["Initial", "Distance", "Inverse", "Coordinate"]
    proving = np.array([local["byType"][kind]["provingMs"]["mean"] / 1000 for kind in types])
    plow = np.array([local["byType"][kind]["provingMs"]["bootstrap95Mean"][0] / 1000 for kind in types])
    phigh = np.array([local["byType"][kind]["provingMs"]["bootstrap95Mean"][1] / 1000 for kind in types])
    constraints = np.array([local["byType"][kind]["r1cs"]["constraints"] for kind in types])
    local_ch = np.array([local["byType"][kind]["registryChallengeGas"]["mean"] for kind in types])
    local_res = np.array([local["byType"][kind]["registryResolutionGas"]["mean"] for kind in types])
    net_ch = np.array([testnet["challengeGas"][kind]["mean"] for kind in types])
    net_res = np.array([testnet["resolutionGas"][kind]["mean"] for kind in types])

    fig, axes = plt.subplots(1, 2, figsize=(7.15, 3.45))
    x = np.arange(len(types))
    axes[0].bar(x, proving, color="#0072B2", width=0.68)
    axes[0].errorbar(x, proving, yerr=[proving - plow, phigh - proving], fmt="none", ecolor="black", capsize=3)
    axes[0].set_xticks(x, labels, rotation=18, ha="right")
    axes[0].set_ylabel("Groth16 proving time (s)")
    axes[0].set_title("(a) Proving time (n=30/type)")
    for idx, value in enumerate(constraints):
        axes[0].text(idx, phigh[idx] + 0.42, f"{value/1000:.0f}k", ha="center", fontsize=7)
    axes[0].set_ylim(0, phigh.max() + 1.25)

    width = 0.34
    axes[1].bar(x - width/2, (local_ch + local_res) / 1000, width, label="Local EVM", color="#0072B2")
    axes[1].bar(x + width/2, (net_ch + net_res) / 1000, width, label="Base Sepolia", color="#D55E00")
    axes[1].set_xticks(x, labels, rotation=18, ha="right")
    axes[1].set_ylabel("Challenge + resolution gas (k)")
    axes[1].set_title("(b) Gas (local n=30/type; testnet n=3/type)")
    axes[1].legend(
        frameon=False,
        loc="upper center",
        bbox_to_anchor=(0.5, -0.25),
        ncol=2,
    )
    for kind, label in zip(types, labels):
        datum = local["byType"][kind]
        add_row(rows, 3, "proving time (ms)", label, 30, datum["provingMs"]["mean"],
                *datum["provingMs"]["bootstrap95Mean"], "LOCAL_REAL_GROTH16")
        add_row(rows, 3, "Base Sepolia resolution gas", label, 3, testnet["resolutionGas"][kind]["mean"],
                provenance="OBSERVED_BASE_SEPOLIA_RECEIPTS")
    fig.suptitle("Optimistic fixed-point geometric-median transition fraud proofs", y=1.02, fontsize=10)
    fig.text(
        0.27,
        -0.015,
        "Bar labels: R1CS constraints; error bars: bootstrap 95% CI.",
        ha="center",
        fontsize=7,
    )
    save_figure(fig, "scenario3_geometric_median_fraud_proofs")
    results["scenario3"] = {
        "local_verified_proofs": local["verifiedProofs"],
        "bundle_mean_proving_ms": local["bundle"]["provingMs"]["mean"],
        "diagnostic_bundle_resolution_gas": local["bundle"]["registryResolutionGas"]["mean"],
        "testnet_verified_chains": testnet["verifiedProofs"],
        "testnet_receipts": testnet["transactionReceipts"],
        "registry": testnet["contractAddresses"]["registry"],
        "claim_boundary": local["interpretation"],
        "testnet_limitations": testnet["limitations"],
    }


def scenario4(rows, results):
    analysis = read_json(INPUTS["scenario4_analysis"])
    data = pd.read_csv(INPUTS["scenario4_aggregate"])
    fig, axes = plt.subplots(1, 2, figsize=(7.15, 3.15))
    for policy, label in [("dual_loop", "Dual loop"), ("single_loop", "Single loop")]:
        subset = data[data.policy == policy].sort_values("offered_load_tps")
        color = COLORS[label]
        axes[0].plot(subset.offered_load_tps, subset.mean_p95_e2e_ms, marker="o", label=label, color=color)
        axes[0].fill_between(subset.offered_load_tps, subset.p95_ci95_low, subset.p95_ci95_high, color=color, alpha=0.14)
        axes[1].plot(subset.offered_load_tps, subset.mean_delivered_throughput_tps, marker="o", label=label, color=color)
        axes[1].fill_between(subset.offered_load_tps, subset.throughput_ci95_low, subset.throughput_ci95_high, color=color, alpha=0.14)
        for row in subset.itertuples():
            add_row(rows, 4, "p95 E2E latency (ms)", f"{label} @ {row.offered_load_tps} tx/s", row.n_seeds,
                    row.mean_p95_e2e_ms, row.p95_ci95_low, row.p95_ci95_high, analysis["provenance"])
    axes[0].set_yscale("log")
    axes[0].set_xlabel("Offered load (tx/s)")
    axes[0].set_ylabel("p95 E2E latency (ms, log scale)")
    axes[0].set_title("(a) Control-path latency")
    axes[0].legend(frameon=False)
    axes[1].plot([0, 80], [0, 80], ls="--", color="gray", lw=0.8, label="Ideal")
    axes[1].set_xlabel("Offered load (tx/s)")
    axes[1].set_ylabel("Delivered throughput (tx/s)")
    axes[1].set_title("(b) Simulated capacity (not production)")
    axes[1].legend(frameon=False)
    fig.text(
        0.5,
        -0.035,
        r"Sustainable if $\geq$80% of seeds achieve throughput ratio $\geq$0.95, p95 $\leq$15 s, and deadline success $\geq$0.99.",
        ha="center",
        fontsize=7,
    )
    save_figure(fig, "scenario4_dual_loop_timescale")
    results["scenario4"] = {
        "design": analysis["design"],
        "capacity": analysis["capacity"],
        "limitation": analysis["limitation"],
    }


def load_training():
    frames = []
    for condition in CONDITIONS:
        for seed in SEEDS:
            path = INPUTS[f"scenario5_{condition}_{seed}"]
            frame = pd.read_csv(path)
            frame["condition"] = condition
            frame["algorithm_seed"] = seed
            frames.append(frame)
    return pd.concat(frames, ignore_index=True)


def condition_label(condition):
    return {
        "clean": "Clean",
        "sign_flip": "Sign flip",
        "model_replacement": "Model replacement",
        "alie": "ALIE",
    }[condition]


def scenario5(rows, results):
    data = load_training()
    checkpoints = data[data.deterministic_global_utility.notna()].copy()
    fig, axes = plt.subplots(1, 2, figsize=(7.15, 3.45))
    checkpoint_summary = []
    clean = checkpoints[checkpoints.condition == "clean"]
    for index, (seed, group) in enumerate(clean.groupby("algorithm_seed")):
        group = group.sort_values("round")
        axes[0].plot(group["round"], group.deterministic_global_utility, color="#9ECAE1", lw=1, alpha=0.9,
                     label="Individual model seeds" if index == 0 else None)
    clean_mean = clean.groupby("round", as_index=False).deterministic_global_utility.mean()
    axes[0].plot(clean_mean["round"], clean_mean.deterministic_global_utility,
                 marker="o", color=COLORS["Clean"], lw=2.3, label="Five-model mean")

    clean_pairs = clean[["algorithm_seed", "round", "deterministic_global_utility"]].rename(
        columns={"deterministic_global_utility": "clean_utility"})
    for condition in CONDITIONS:
        label = condition_label(condition)
        cdata = checkpoints[checkpoints.condition == condition]
        for rnd, group in cdata.groupby("round"):
            mean, low, high = bootstrap_mean(group.deterministic_global_utility, samples=10000)
            checkpoint_summary.append({"condition": condition, "round": int(rnd), "mean": mean, "low": low, "high": high})
            add_row(rows, 5, "deterministic global utility", f"{label} round {int(rnd)}", len(group), mean, low, high,
                    "CONTROLLED_FEDERATED_SAC_TRAINING")
        if condition == "clean":
            continue
        paired = cdata.merge(clean_pairs, on=["algorithm_seed", "round"])
        paired["delta"] = paired.deterministic_global_utility - paired.clean_utility
        xs, means, lows, highs = [], [], [], []
        for rnd, group in paired.groupby("round"):
            mean, low, high = bootstrap_mean(group.delta, samples=10000)
            xs.append(rnd); means.append(mean); lows.append(low); highs.append(high)
        xs = np.asarray(xs); means = np.asarray(means); lows = np.asarray(lows); highs = np.asarray(highs)
        axes[1].plot(xs, means, marker="o", color=COLORS[label], label=label)
        axes[1].fill_between(xs, lows, highs, color=COLORS[label], alpha=0.12)
    axes[0].set_xlabel("Federation round")
    axes[0].set_ylabel("Deterministic global utility")
    axes[0].set_title("(a) Clean frozen checkpoints by model seed")
    axes[0].legend(
        frameon=False,
        loc="upper center",
        bbox_to_anchor=(0.5, -0.23),
        ncol=2,
        fontsize=7.5,
    )
    axes[1].set_xlabel("Federation round")
    axes[1].axhline(0, color="black", lw=0.8)
    axes[1].set_ylabel("Utility delta vs same-seed clean")
    axes[1].set_title("(b) Byzantine-training effect (95% CI)")
    axes[1].legend(frameon=False)
    save_figure(fig, "scenario5_federated_sac_training")
    results["scenario5"] = {
        "workers": 30,
        "federation_rounds": 20,
        "frozen_models": 5,
        "aggregation": "geometric median over 62,218 online actor/Q1/Q2 parameters",
        "attack_training_fraction": "9/30 Byzantine workers in attacked arms",
        "checkpoint_summary": checkpoint_summary,
        "interpretation": "Training evidence supports reproducible federated optimization; it is not, by itself, the final comparative claim.",
    }


def scenario6(rows, results):
    final = read_json(INPUTS["scenario1_final"])
    attacks = final["bootstraps"]["attacks_vs_paired_clean"]
    diag = final["attackDiagnostics"]
    order = ["sign_flip", "model_replacement", "alie"]
    labels = [condition_label(item) for item in order]
    means = np.array([attacks[item]["mean"] for item in order])
    lows = np.array([attacks[item]["low"] for item in order])
    highs = np.array([attacks[item]["high"] for item in order])
    worst = np.array([diag[item]["worstProfileScheduleDeltaVsClean"] for item in order])
    fig, ax = plt.subplots(figsize=(7.15, 3.15))
    y = np.arange(len(order))
    ax.axvspan(-0.003, 0.0006, color="#009E73", alpha=0.08, label="Acceptable region (delta >= -0.003)")
    ax.axvline(-0.003, color="#009E73", ls="--", lw=1)
    ax.axvline(0, color="black", lw=0.8)
    ax.errorbar(means, y, xerr=[means - lows, highs - means], fmt="o", color="#0072B2", capsize=4,
                label="Paired mean and 95% CI")
    ax.scatter(worst, y, marker="x", color="#D55E00", s=45, label="Worst profile/schedule")
    ax.set_yticks(y, labels)
    ax.set_xlabel("Constrained-utility delta vs paired clean federation")
    ax.set_title(r"Byzantine robustness (9/30 workers)" "\n" r"5 frozen actors $\times$ 20 evaluation seeds $\times$ 6 cells")
    ax.legend(
        frameon=False,
        loc="upper center",
        bbox_to_anchor=(0.5, -0.24),
        ncol=3,
        fontsize=7.5,
        columnspacing=1.4,
        handletextpad=0.6,
    )
    save_figure(fig, "scenario6_byzantine_robustness")
    for item, label in zip(order, labels):
        datum = attacks[item]
        add_row(rows, 6, "attack utility delta vs paired clean", label, 600, datum["mean"], datum["low"], datum["high"],
                "LOCKED_ONE_TIME_FINAL_EVALUATION")
    results["scenario6"] = {
        "decision": final["decision"],
        "byzantine_workers": 9,
        "total_workers": 30,
        "non_inferiority_margin": -0.003,
        "attacks_vs_paired_clean": attacks,
        "diagnostics": diag,
    }


def write_report_legacy(results, rows, manifest):
    s1 = results["scenario1"]["paired_differences"]
    s3 = results["scenario3"]
    s4 = results["scenario4"]
    s6 = results["scenario6"]
    report = f"""# CHARON canonical experimental results (V2.9.4)\n\nGenerated from checksum-recorded canonical inputs. Historical and superseded development runs are excluded.\n\n## Scenario 1 — Adaptive routing\n\nThe locked V2.9.4 CHARON actor is evaluated on a common synthetic routing workload. Paired constrained-utility gains are **{s1['CHARON_minus_ACHERON']['mean']:.4f}** over tuned ACHERON (95% CI {s1['CHARON_minus_ACHERON']['low']:.4f} to {s1['CHARON_minus_ACHERON']['high']:.4f}), **{s1['CHARON_minus_LayerZero-inspired (simulation)']['mean']:.4f}** over the LayerZero-inspired abstraction, and **{s1['CHARON_minus_zkBridge-inspired (simulation)']['mean']:.4f}** over the zkBridge-inspired abstraction. LayerZero and zkBridge numbers are simulator abstractions, not measurements of their production protocols.\n\nFigure: `assets/scenario1_four_policy_comparison.pdf`.\n\n## Scenario 2 — zkTLS statement-boundary negative tests\n\nAll **{results['scenario2']['passed']}/{results['scenario2']['total']}** tests passed (14 deterministic plus 100 fuzz cases). The fixture binds URL, method, response predicate, context, signature, freshness, and replay identifier. It does not bind chain reorg policy, block hash, provider quorum, or common-mode provider failure.\n\nFigure: `assets/scenario2_negative_security_tests.pdf`.\n\n## Scenario 3 — Geometric-median fraud-proof feasibility\n\nThe local benchmark verified **{s3['local_verified_proofs']}/120** real Groth16 proofs. A diagnostic four-challenge bundle took **{s3['bundle_mean_proving_ms']/1000:.2f} s** to prove and **{s3['diagnostic_bundle_resolution_gas']:.0f}** local resolution gas. Base Sepolia produced **{s3['testnet_verified_chains']}/12** complete challenge-resolution chains across **{s3['testnet_receipts']}** receipts; registry `{s3['registry']}`. This is an optimistic, challengeable fixed-point trace under data availability—not a monolithic SNARK and not a bit-identical proof of JavaScript float64 aggregation.\n\nFigure: `assets/scenario3_geometric_median_fraud_proofs.pdf`.\n\n## Scenario 4 — Dual-loop timescale separation\n\nIn the paired discrete-event sensitivity experiment, the maximum tested sustainable load was **{s4['capacity'][0]['maximum_tested_sustainable_load_tps']} tx/s** for the dual loop and **{s4['capacity'][1]['maximum_tested_sustainable_load_tps']} tx/s** for the single loop. Aggregation windows are sensitivity parameters rather than measured FedAvg/proof latency.\n\nFigure: `assets/scenario4_dual_loop_timescale.pdf`.\n\n## Scenario 5 — Federated SAC training\n\nFive frozen global models were trained with 30 workers for 20 federation rounds. Runtime aggregation is geometric median over 62,218 online actor/Q1/Q2 parameters. The figure reports checkpoint utility and non-IID worker-model dispersion for clean and three Byzantine-training arms. It should be used as training-dynamics evidence, not as the final system comparison.\n\nFigure: `assets/scenario5_federated_sac_training.pdf`.\n\n## Scenario 6 — Locked final Byzantine robustness\n\nAt 9/30 Byzantine workers, paired utility deltas versus clean were **{s6['attacks_vs_paired_clean']['sign_flip']['mean']:.6f}** (sign flip), **{s6['attacks_vs_paired_clean']['model_replacement']['mean']:.6f}** (model replacement), and **{s6['attacks_vs_paired_clean']['alie']['mean']:.6f}** (ALIE). All CIs and worst profile/schedule deltas remain above the predeclared −0.003 non-inferiority margin. Decision: `{s6['decision']}`.\n\nFigure: `assets/scenario6_byzantine_robustness.pdf`.\n\n## Usage rule\n\nUse these six figures as the canonical main-text candidates. Local E2E, public-testnet smoke, standalone zkTLS, and detailed testnet deployment tables are supporting evidence and should go to a table or appendix rather than be mixed into Scenarios 1–6.\n\n## Machine-readable outputs\n\n- `metrics/publication_canonical_v294/canonical_results.json`\n- `metrics/publication_canonical_v294/canonical_results.csv`\n- `metrics/publication_canonical_v294/input_manifest.json`\n"""
    (ROOT / "PUBLICATION_CANONICAL_RESULTS_V294.md").write_text(report, encoding="utf-8")
    (OUT / "canonical_results.md").write_text(report, encoding="utf-8")
    with (OUT / "canonical_results.json").open("w", encoding="utf-8") as handle:
        json.dump(results, handle, indent=2, ensure_ascii=False)
    pd.DataFrame(rows).to_csv(OUT / "canonical_results.csv", index=False, quoting=csv.QUOTE_MINIMAL)
    with (OUT / "input_manifest.json").open("w", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2)


def write_report(results, rows, manifest):
    secondary = results["scenario1"]["paired_differences"]
    primary = read_json(INPUTS["scenario1_final"])["bootstraps"]
    s3 = results["scenario3"]
    s4 = results["scenario4"]
    s6 = results["scenario6"]
    report = f"""# CHARON canonical experimental results (V2.9.4)

Generated from checksum-recorded canonical inputs. Historical and superseded development runs are excluded.

## Scenario 1 - Adaptive routing

**Primary locked-final evidence (seeds 41-60).** CHARON minus tuned static ACHERON is **{primary['clean_vs_retuned_static']['mean']:.6f}** (95% CI {primary['clean_vs_retuned_static']['low']:.6f} to {primary['clean_vs_retuned_static']['high']:.6f}); versus causal MPC it is **{primary['clean_vs_causal_mpc']['mean']:.6f}** (95% CI {primary['clean_vs_causal_mpc']['low']:.6f} to {primary['clean_vs_causal_mpc']['high']:.6f}); versus periodic DAO(d=5) it is **{primary['clean_vs_periodic_dao']['mean']:.6f}**; and versus event DAO(d=5) it is **{primary['clean_vs_event_dao']['mean']:.6f}**.

**Secondary abstraction comparison (seeds 81-100).** Paired constrained-utility gains are **{secondary['CHARON_minus_ACHERON']['mean']:.6f}** over tuned ACHERON (95% CI {secondary['CHARON_minus_ACHERON']['low']:.6f} to {secondary['CHARON_minus_ACHERON']['high']:.6f}), **{secondary['CHARON_minus_LayerZero-inspired (simulation)']['mean']:.6f}** over the LayerZero-inspired abstraction (95% CI {secondary['CHARON_minus_LayerZero-inspired (simulation)']['low']:.6f} to {secondary['CHARON_minus_LayerZero-inspired (simulation)']['high']:.6f}), and **{secondary['CHARON_minus_zkBridge-inspired (simulation)']['mean']:.6f}** over the zkBridge-inspired abstraction (95% CI {secondary['CHARON_minus_zkBridge-inspired (simulation)']['low']:.6f} to {secondary['CHARON_minus_zkBridge-inspired (simulation)']['high']:.6f}). These are simulator abstractions, not measurements of production LayerZero or zkBridge.

Figure: `assets/scenario1_four_policy_comparison.pdf`.

## Scenario 2 - zkTLS statement-boundary negative tests

All **{results['scenario2']['passed']}/{results['scenario2']['total']}** tests passed (14 deterministic plus 100 fuzz cases). Two valid controls were correctly accepted; invalid fixtures were correctly rejected at binding, signature, freshness, or replay checks. The fixture binds URL, method, response predicate, context, signature, freshness, and replay identifier. It does not bind chain reorg policy, block hash, provider quorum, or common-mode provider failure.

Figure: `assets/scenario2_negative_security_tests.pdf`.

## Scenario 3 - Optimistic fixed-point geometric-median transition fraud proofs

The local benchmark verified **{s3['local_verified_proofs']}/120** real Groth16 proofs, with 30 samples per challenge type; error bars are bootstrap 95% CIs of the mean. The **{s3['bundle_mean_proving_ms']/1000:.2f} s** and **{s3['diagnostic_bundle_resolution_gas']:.0f} gas** figures are sums across a diagnostic bundle containing all four challenge types, not the normal cost of one challenged transition. Panel (b) reports challenge-plus-resolution gas per type. Base Sepolia produced **{s3['testnet_verified_chains']}/12** complete chains (3 per proof type) across **{s3['testnet_receipts']}** receipts; registry `{s3['registry']}`. In normal optimistic operation without a challenge, no Groth16 challenge proof is generated. This is a challengeable fixed-point trace under data availability, not a monolithic SNARK and not a bit-identical proof of JavaScript float64 aggregation.

Figure: `assets/scenario3_geometric_median_fraud_proofs.pdf`.

## Scenario 4 - Dual-loop timescale separation

In the paired discrete-event sensitivity experiment, the maximum tested sustainable load was **{s4['capacity'][0]['maximum_tested_sustainable_load_tps']} tx/s** for the dual loop and **{s4['capacity'][1]['maximum_tested_sustainable_load_tps']} tx/s** for the single loop. Sustainable requires at least 80% of paired seeds to achieve throughput ratio >=0.95, p95 <=15,000 ms, and deadline success >=0.99. Aggregation windows are sensitivity parameters rather than measured FedAvg/proof latency; throughput is simulated, not production deployment throughput.

Figure: `assets/scenario4_dual_loop_timescale.pdf`.

## Scenario 5 - Federated SAC training

Five frozen global models were trained with 30 workers for 20 federation rounds. Runtime aggregation is geometric median over 62,218 online actor/Q1/Q2 parameters. Panel (a) shows deterministic checkpoint utility for each of the five clean global-model seeds plus their mean. Panel (b) reports paired utility deltas of the Byzantine-training arms relative to their same-seed clean models. This is training-dynamics evidence, not the final system comparison and not a claim of monotonic convergence.

Figure: `assets/scenario5_federated_sac_training.pdf`.

## Scenario 6 - Locked final Byzantine robustness

The design crosses 5 frozen actors x 20 final seeds x 6 profile/schedule cells. At 9/30 Byzantine workers, paired utility deltas versus clean were **{s6['attacks_vs_paired_clean']['sign_flip']['mean']:.6f}** (sign flip), **{s6['attacks_vs_paired_clean']['model_replacement']['mean']:.6f}** (model replacement), and **{s6['attacks_vs_paired_clean']['alie']['mean']:.6f}** (ALIE). All CIs and worst profile/schedule deltas remain above the predeclared -0.003 non-inferiority margin. Decision: `{s6['decision']}`.

Figure: `assets/scenario6_byzantine_robustness.pdf`.

## Usage rule

Use the primary panel of Scenario 1 for the locked-final claim. Treat its LayerZero/zkBridge panel as secondary simulation evidence. Local E2E, public-testnet smoke, standalone zkTLS, and detailed testnet deployment tables are supporting evidence for a table or appendix.

## Machine-readable outputs

- `metrics/publication_canonical_v294/canonical_results.json`
- `metrics/publication_canonical_v294/canonical_results.csv`
- `metrics/publication_canonical_v294/input_manifest.json`
- `SHA256SUMS.json`
"""
    (ROOT / "PUBLICATION_CANONICAL_RESULTS_V294.md").write_text(report, encoding="utf-8")
    (OUT / "canonical_results.md").write_text(report, encoding="utf-8")
    with (OUT / "canonical_results.json").open("w", encoding="utf-8") as handle:
        json.dump(results, handle, indent=2, ensure_ascii=False)
    pd.DataFrame(rows).to_csv(OUT / "canonical_results.csv", index=False, quoting=csv.QUOTE_MINIMAL)
    with (OUT / "input_manifest.json").open("w", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2)


def write_output_checksums():
    targets = [ROOT / "PUBLICATION_CANONICAL_RESULTS_V294.md"]
    targets.extend(sorted(ASSETS.glob("scenario*.png")))
    targets.extend(sorted(ASSETS.glob("scenario*.pdf")))
    targets.extend(sorted(OUT.glob("*")))
    payload = {
        "schemaVersion": 1,
        "scope": "CHARON_V2_9_4_CANONICAL_PUBLICATION_OUTPUTS",
        "files": [
            {
                "path": str(path.relative_to(ROOT)).replace("\\", "/"),
                "sha256": sha256(path),
                "bytes": path.stat().st_size,
            }
            for path in targets if path.is_file()
        ],
    }
    with (ROOT / "SHA256SUMS.json").open("w", encoding="utf-8") as handle:
        json.dump(payload, handle, indent=2)


def write_publication_package():
    package_path = ROOT / "CHARON_PUBLICATION_CANONICAL_V294.zip"
    fixed_time = (2026, 8, 2, 0, 0, 0)
    files = [
        ROOT / "PUBLICATION_CANONICAL_RESULTS_V294.md",
        ROOT / "SHA256SUMS.json",
        ROOT / "package.json",
        ROOT / "package-lock.json",
        ROOT / "script/generate_canonical_publication_results.py",
        ROOT / "script/run-canonical-publication-results.js",
    ]
    files.extend(sorted(ASSETS.glob("scenario*.png")))
    files.extend(sorted(ASSETS.glob("scenario*.pdf")))
    files.extend(sorted(OUT.glob("*")))
    files.extend(INPUTS.values())
    unique = sorted({path.resolve() for path in files if path.is_file()}, key=lambda path: str(path).lower())
    with zipfile.ZipFile(package_path, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for path in unique:
            relative = str(path.relative_to(ROOT)).replace("\\", "/")
            info = zipfile.ZipInfo(relative, date_time=fixed_time)
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            archive.writestr(info, path.read_bytes())


def main():
    require_inputs()
    OUT.mkdir(parents=True, exist_ok=True)
    ASSETS.mkdir(parents=True, exist_ok=True)
    style()
    manifest = {
        "schemaVersion": 1,
        "pipeline": "CHARON_V2_9_4_CANONICAL_PUBLICATION",
        "inputs": {
            key: {"path": str(path.relative_to(ROOT)), "sha256": sha256(path), "bytes": path.stat().st_size}
            for key, path in sorted(INPUTS.items())
        },
        "excluded": [
            "superseded DQN/FRL development evidence",
            "historical FedAvg circuit benchmark",
            "historical VDF and integrated-fast-loop benchmark",
            "old Scenario 6 controller recovery experiment",
        ],
    }
    rows = []
    results = {"schemaVersion": 1, "canonicalArchitecture": "V2.9.4 federated SAC + geometric median"}
    scenario1(rows, results)
    scenario2(rows, results)
    scenario3(rows, results)
    scenario4(rows, results)
    scenario5(rows, results)
    scenario6(rows, results)
    write_report(results, rows, manifest)
    write_output_checksums()
    write_publication_package()
    print(f"Canonical summary written to {OUT}")
    print(f"Six publication figures written to {ASSETS}")


if __name__ == "__main__":
    main()
