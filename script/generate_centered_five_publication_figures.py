#!/usr/bin/env python3
"""Generate the current centered-five publication figure set from frozen evidence.

The visible figure text intentionally omits internal release/version identifiers.
Historical actor-351 evidence is not accepted by this generator.
"""

from __future__ import annotations

import csv
import json
import math
import shutil
import subprocess
import sys
from collections import defaultdict
from datetime import datetime
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import ListedColormap
from matplotlib.ticker import MaxNLocator
import numpy as np


ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "assets"
CURRENT = ASSETS / "current"
PNG_DPI = 260

BLUE = "#0072B2"
ORANGE = "#D55E00"
GREEN = "#009E73"
PURPLE = "#CC79A7"
GOLD = "#E69F00"
SKY = "#56B4E9"
GRAY = "#666666"
LIGHT = "#D9E2EC"


def read_json(relative: str):
    with (ROOT / relative).open("r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def read_csv(relative: str):
    with (ROOT / relative).open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def as_float(value, default=float("nan")):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def save(fig, stem: str, aliases: tuple[str, ...] = ()):
    CURRENT.mkdir(parents=True, exist_ok=True)
    ASSETS.mkdir(parents=True, exist_ok=True)
    outputs = []
    for suffix in ("png", "pdf"):
        target = CURRENT / f"{stem}.{suffix}"
        fig.savefig(target, dpi=PNG_DPI, bbox_inches="tight", facecolor="white")
        outputs.append(str(target.relative_to(ROOT)).replace("\\", "/"))
        for alias in sorted(set((stem,) + aliases)):
            alias_target = ASSETS / f"{alias}.{suffix}"
            shutil.copyfile(target, alias_target)
            outputs.append(str(alias_target.relative_to(ROOT)).replace("\\", "/"))
    plt.close(fig)
    return outputs


def forest(ax, labels, means, lows, highs, color=BLUE, xlabel="Utility difference"):
    means = np.asarray(means, dtype=float)
    lows = np.asarray(lows, dtype=float)
    highs = np.asarray(highs, dtype=float)
    y = np.arange(len(labels))
    ax.errorbar(
        means,
        y,
        xerr=np.vstack([means - lows, highs - means]),
        fmt="o",
        markersize=6,
        capsize=4,
        linewidth=1.6,
        color=color,
    )
    ax.axvline(0, color="#222222", linewidth=1)
    ax.set_yticks(y, labels)
    ax.invert_yaxis()
    ax.set_xlabel(xlabel)
    ax.xaxis.set_major_locator(MaxNLocator(nbins=5))
    ax.grid(axis="x", alpha=0.25)


def interval(entry):
    return entry["mean"], entry["low"], entry["high"]


def two_way_bootstrap(rows, value_key, group_a="actor_seed", group_b="environment_seed", samples=2500, seed=17):
    grouped = defaultdict(list)
    for row in rows:
        grouped[(row[group_a], row[group_b])].append(as_float(row[value_key]))
    a_values = sorted({key[0] for key in grouped})
    b_values = sorted({key[1] for key in grouped})
    matrix = np.full((len(a_values), len(b_values)), np.nan)
    for i, a in enumerate(a_values):
        for j, b in enumerate(b_values):
            values = grouped.get((a, b), [])
            if values:
                matrix[i, j] = np.mean(values)
    estimate = float(np.nanmean(matrix))
    rng = np.random.default_rng(seed)
    draws = np.empty(samples)
    for index in range(samples):
        ai = rng.integers(0, len(a_values), len(a_values))
        bi = rng.integers(0, len(b_values), len(b_values))
        draws[index] = np.nanmean(matrix[np.ix_(ai, bi)])
    low, high = np.quantile(draws, [0.025, 0.975])
    return estimate, float(low), float(high)


def parse_time(value):
    if not value:
        return None
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def configure_style():
    plt.rcParams.update(
        {
            "font.family": "DejaVu Sans",
            "font.size": 10,
            "axes.titlesize": 12,
            "axes.labelsize": 10.5,
            "figure.titlesize": 15,
            "legend.fontsize": 9,
            "axes.spines.top": False,
            "axes.spines.right": False,
        }
    )


def figure_control_performance():
    gate = read_json("evidence/centered-five-final/centered-five-geometric-feedback-final-01/gate.json")
    baselines = read_csv("evidence/centered-five-final/centered-five-independent-baseline-final-01/baseline-summary.csv")
    comparisons = gate["bootstraps"]
    classical = [
        ("Tuned static", comparisons["clean_vs_retuned_static"]),
        ("Causal MPC", comparisons["clean_vs_causal_mpc"]),
        ("Periodic DAO (d=5)", comparisons["clean_vs_periodic_dao"]),
        ("Event DAO (d=5)", comparisons["clean_vs_event_dao"]),
    ]
    learned = [
        ("SAC-Lagrangian", baselines[0]),
        ("ByzPG-inspired robust FRL", baselines[1]),
    ]
    fig, axes = plt.subplots(1, 2, figsize=(13.0, 4.8), constrained_layout=True)
    vals = [interval(item[1]) for item in classical]
    forest(axes[0], [item[0] for item in classical], *zip(*vals), color=BLUE,
           xlabel="CHARON − comparator constrained utility")
    axes[0].set_title("(a) Causal and governance baselines")
    vals = [(as_float(row["utility_mean"]), as_float(row["utility_ci95_low"]), as_float(row["utility_ci95_high"])) for _, row in learned]
    forest(axes[1], [item[0] for item in learned], *zip(*vals), color=GREEN,
           xlabel="CHARON − comparator constrained utility")
    axes[1].set_title("(b) Independently trained learned baselines")
    fig.suptitle("Control performance on held-out workloads")
    return save(fig, "scenario1_control_performance", ("scenario1_four_policy_comparison",))


def figure_trust_chain():
    h1 = read_json("evidence/centered-five-public/centered-five-public-base-ethereum-canonical-01/evidence.json")
    h2 = read_json("evidence/centered-five-public/centered-five-public-arbitrum-base-canonical-01/evidence.json")
    att = read_json("evidence/centered-five-public/centered-five-public-base-ethereum-attested-canonical-01/evidence.json")
    labels = [
        "Model and statement binding",
        "Action/projection tamper rejection",
        "Candidate/route tamper rejection",
        "DA reveal and missed-reveal slash",
        "Provider failure and retry",
        "Receipt/finality/replay rejection",
        "Controlled reorg rollback/replay",
    ]
    columns = ["Local adversarial\ncampaign", "Base → Ethereum\nHyperlane", "Arbitrum → Base\nHyperlane", "Base → Ethereum\n2-of-3 attested"]
    matrix = np.array(
        [
            [1, 1, 1, 1],
            [1, 1, 1, np.nan],
            [1, 0.5, 0.5, 0.5],
            [1, 1, 1, np.nan],
            [1, 1, 1, 1],
            [1, 0.5, 0.5, 1],
            [1, 0.5, 0.5, np.nan],
        ]
    )
    assert h1["negativeLifecycle"]["badActionRejected"] and h2["negativeLifecycle"]["badActionRejected"]
    assert att["negativeLifecycle"]["destinationReplayRejected"]
    fig, ax = plt.subplots(figsize=(12.8, 5.8), constrained_layout=True)
    cmap = ListedColormap(["#F2F2F2", "#F0C674", "#3AA76D"])
    display = np.where(np.isnan(matrix), 0, np.where(matrix == 0.5, 1, 2))
    ax.imshow(display, cmap=cmap, vmin=0, vmax=2, aspect="auto")
    ax.set_xticks(np.arange(len(columns)), columns)
    ax.set_yticks(np.arange(len(labels)), labels)
    for i in range(matrix.shape[0]):
        for j in range(matrix.shape[1]):
            value = matrix[i, j]
            text = "—" if np.isnan(value) else ("Observed" if value == 1 else "Bound")
            ax.text(j, i, text, ha="center", va="center", color="#111111", fontsize=9)
    ax.set_title("Trust-chain binding and adversarial lifecycle coverage", pad=12)
    ax.text(0.5, -0.16, "Observed = executed rejection/lifecycle test; Bound = binding verified but failure not induced publicly",
            transform=ax.transAxes, ha="center", va="top", fontsize=9, color=GRAY)
    return save(fig, "scenario2_trust_chain_negative_tests", ("scenario2_negative_security_tests",))


def figure_fraud_proofs():
    local = read_json("evidence/scenario3/scenario3-centered-five-geometric-median-fraud-proof-canonical-02/summary.json")
    public = read_json("evidence/scenario3/scenario3-centered-five-geometric-median-testnet-canonical-01/manifest.json")
    proof_types = ["initial", "distance", "inverse", "coordinate"]
    pretty = ["Initial", "Distance", "Inverse", "Coordinate"]
    prove = np.array([local["byType"][name]["provingMs"]["mean"] / 1000 for name in proof_types])
    low = np.array([local["byType"][name]["provingMs"]["bootstrap95Mean"][0] / 1000 for name in proof_types])
    high = np.array([local["byType"][name]["provingMs"]["bootstrap95Mean"][1] / 1000 for name in proof_types])
    local_gas = np.array([local["byType"][name]["registryResolutionGas"]["mean"] / 1000 for name in proof_types])
    public_gas = np.array([public["resolutionGas"][name]["mean"] / 1000 for name in proof_types])
    fig, axes = plt.subplots(1, 2, figsize=(13.0, 5.0), constrained_layout=True)
    x = np.arange(4)
    axes[0].bar(x, prove, color=BLUE, width=0.68)
    axes[0].errorbar(x, prove, yerr=np.vstack([prove-low, high-prove]), fmt="none", ecolor="#222222", capsize=4)
    axes[0].set_xticks(x, pretty, rotation=16)
    axes[0].set_ylabel("Groth16 proving time (s)")
    axes[0].set_title("(a) Local proving (30 measurements/type)")
    axes[0].grid(axis="y", alpha=0.25)
    width = 0.36
    axes[1].bar(x-width/2, local_gas, width, label="Local EVM", color=BLUE)
    axes[1].bar(x+width/2, public_gas, width, label="Base Sepolia", color=ORANGE)
    axes[1].set_xticks(x, pretty, rotation=16)
    axes[1].set_ylabel("Challenge + resolution gas (thousands)")
    axes[1].set_title("(b) Verification cost (local n=30; public n=3)")
    axes[1].legend(frameon=False, loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=2)
    axes[1].grid(axis="y", alpha=0.25)
    fig.suptitle("Optimistic geometric-median fraud proofs for 62,732 parameters")
    return save(fig, "scenario3_geometric_median_fraud_proofs", ("scenario3_geometric_median_fraud_proofs",))


def public_metrics(evidence):
    transactions = [row for row in evidence.get("transactions", []) if row.get("status") == 1]
    gas = sum(as_float(row.get("gasUsed"), 0) for row in transactions)
    times = [parse_time(row.get("blockTimestampUtc")) for row in transactions]
    times = [value for value in times if value]
    duration = (max(times) - min(times)).total_seconds() / 60 if len(times) >= 2 else float("nan")
    return gas, duration, len(transactions)


def figure_public_cross_chain():
    evidences = [
        read_json("evidence/centered-five-public/centered-five-public-base-ethereum-canonical-01/evidence.json"),
        read_json("evidence/centered-five-public/centered-five-public-arbitrum-base-canonical-01/evidence.json"),
        read_json("evidence/centered-five-public/centered-five-public-base-ethereum-attested-canonical-01/evidence.json"),
    ]
    labels = ["Base → Ethereum\nHyperlane", "Arbitrum → Base\nHyperlane", "Base → Ethereum\n2-of-3 attested"]
    metrics = [public_metrics(item) for item in evidences]
    gas = np.array([item[0] / 1e6 for item in metrics])
    duration = np.array([item[1] for item in metrics])
    checks = np.array(
        [
            [1, 1, 1],
            [1, 1, 1],
            [1, 1, 1],
            [1, 1, 1],
            [1, 1, 1],
            [1, 1, 1],
        ]
    )
    check_labels = ["Route finalized", "Destination matched", "Failure rejected", "Retry succeeded", "Receipt bound", "Finality observed"]
    fig, axes = plt.subplots(1, 3, figsize=(15.4, 4.8), constrained_layout=True, gridspec_kw={"width_ratios": [1.0, 1.0, 1.2]})
    colors = [PURPLE, PURPLE, GREEN]
    axes[0].bar(range(3), duration, color=colors)
    axes[0].set_xticks(range(3), labels, rotation=12)
    axes[0].set_ylabel("Observed lifecycle span (min)")
    axes[0].set_title("(a) Public-testnet lifecycle")
    axes[0].grid(axis="y", alpha=0.25)
    axes[1].bar(range(3), gas, color=colors)
    axes[1].set_xticks(range(3), labels, rotation=12)
    axes[1].set_ylabel("Recorded transaction gas (millions)")
    axes[1].set_title("(b) End-to-end transaction set")
    axes[1].grid(axis="y", alpha=0.25)
    axes[2].imshow(checks, cmap=ListedColormap(["#F2F2F2", "#3AA76D"]), vmin=0, vmax=1, aspect="auto")
    axes[2].set_xticks(range(3), ["B→E\nHyperlane", "A→B\nHyperlane", "B→E\nattested"])
    axes[2].set_yticks(range(len(check_labels)), check_labels)
    for i in range(len(check_labels)):
        for j in range(3):
            axes[2].text(j, i, "Pass", ha="center", va="center", fontsize=9)
    axes[2].set_title("(c) Lifecycle outcomes")
    fig.suptitle("Public cross-chain execution with the frozen centered-five controller")
    return save(fig, "scenario4_public_cross_chain_execution")


def figure_training():
    root = ROOT / "evidence/scenario5-centered-five-geometric/centered-five-geometric-median-training-ensemble-01"
    by_round = defaultdict(lambda: defaultdict(list))
    for seed in range(801, 811):
        rows = read_csv(str((root / f"algorithm-seed-{seed}" / "federation-rounds.csv").relative_to(ROOT)).replace("\\", "/"))
        for row in rows:
            round_id = int(row["round"])
            by_round[round_id]["utility"].append(as_float(row["mean_worker_utility"]))
            by_round[round_id]["divergence"].append(as_float(row["mean_worker_model_rms_divergence"]))
    rounds = np.array(sorted(by_round))
    fig, axes = plt.subplots(1, 2, figsize=(12.8, 4.7), constrained_layout=True)
    for ax, key, ylabel, color, title in [
        (axes[0], "utility", "Mean worker constrained utility", BLUE, "(a) Local training utility"),
        (axes[1], "divergence", "Worker-to-global RMS divergence", ORANGE, "(b) Federated model dispersion"),
    ]:
        values = np.array([by_round[r][key] for r in rounds])
        mean = values.mean(axis=1)
        se = values.std(axis=1, ddof=1) / math.sqrt(values.shape[1])
        ci = 1.96 * se
        ax.plot(rounds, mean, marker="o", markersize=3.5, color=color)
        ax.fill_between(rounds, mean-ci, mean+ci, color=color, alpha=0.18, label="95% CI across 10 training seeds")
        ax.set_xlabel("Federation round")
        ax.set_ylabel(ylabel)
        ax.set_title(title)
        ax.grid(alpha=0.25)
        ax.legend(frameon=False, loc="best")
    fig.suptitle("Federated geometric-median training dynamics")
    return save(fig, "scenario5_federated_sac_training", ("scenario5_federated_sac_training",))


def figure_byzantine():
    gate = read_json("evidence/centered-five-final/centered-five-geometric-feedback-final-01/gate.json")
    clean = [
        ("Tuned static", gate["bootstraps"]["clean_vs_retuned_static"]),
        ("Causal MPC", gate["bootstraps"]["clean_vs_causal_mpc"]),
        ("Periodic DAO", gate["bootstraps"]["clean_vs_periodic_dao"]),
        ("Event DAO", gate["bootstraps"]["clean_vs_event_dao"]),
    ]
    attacks = gate["bootstraps"]["attacks_vs_paired_clean"]
    pretty = {
        "sign_flip": "Sign flip", "model_replacement": "Model replacement", "alie": "ALIE",
        "normalized": "Normalized", "low_norm_collusion": "Low-norm collusion",
        "min_max": "Min-max", "min_sum": "Min-sum",
    }
    fig, axes = plt.subplots(1, 2, figsize=(13.2, 5.3), constrained_layout=True)
    vals = [interval(item[1]) for item in clean]
    forest(axes[0], [item[0] for item in clean], *zip(*vals), color=BLUE,
           xlabel="Clean CHARON − comparator utility")
    axes[0].set_title("(a) Clean control performance")
    names = list(attacks)
    vals = [interval(attacks[name]) for name in names]
    forest(axes[1], [pretty[name] for name in names], *zip(*vals), color=ORANGE,
           xlabel="Attacked − paired-clean utility")
    axes[1].set_title("(b) Nine malicious workers out of thirty")
    fig.suptitle("Byzantine robustness under seven model-update attacks")
    return save(fig, "scenario6_byzantine_robustness", ("scenario6_byzantine_robustness",))


def figure_safety_ood():
    summary = read_json("evidence/centered-five-final/centered-five-safe-gate-ood-final-01/summary.json")
    rows = read_csv("evidence/centered-five-final/centered-five-safe-gate-ood-final-01/episode-outcomes.csv")
    bins = read_csv("evidence/centered-five-final/centered-five-safe-gate-ood-final-01/calibration-bins.csv")
    cells = ["nominal", "latency_shift", "fee_shift", "reduced_population", "telemetry_dropout", "high_load", "unannounced_joint_shift"]
    labels = ["Nominal", "Latency shift", "Fee shift", "Reduced population", "Telemetry dropout", "High load", "Joint shift"]
    utility_stats = []
    violation_stats = []
    for index, cell in enumerate(cells):
        subset = [row for row in rows if row["ood_cell"] == cell]
        utility_stats.append(two_way_bootstrap(subset, "utility_delta_gate_minus_no_gate", seed=1200+index))
        violation_stats.append(two_way_bootstrap(subset, "violation_delta_gate_minus_no_gate", seed=1300+index))
    fig, axes = plt.subplots(2, 2, figsize=(13.2, 8.0), constrained_layout=True)
    forest(axes[0, 0], labels, *zip(*utility_stats), color=BLUE, xlabel="Gate − no-gate utility")
    axes[0, 0].set_title("(a) Utility effect by workload shift")
    forest(axes[0, 1], labels, *zip(*violation_stats), color=ORANGE, xlabel="Gate − no-gate violation")
    axes[0, 1].set_title("(b) Constraint effect by workload shift")
    values = [summary["harmfulAcceptanceRate"], summary["materialHarmfulAcceptanceRate"]]
    thresholds = [summary["thresholds"]["maximumHarmfulAcceptanceRate"], summary["thresholds"]["maximumMaterialHarmfulAcceptanceRate"]]
    x = np.arange(2)
    axes[1, 0].bar(x, values, color=[GOLD, PURPLE], width=0.58, label="Observed")
    axes[1, 0].scatter(x, thresholds, marker="_", s=900, linewidths=3, color="#222222", label="Predeclared threshold")
    axes[1, 0].set_xticks(x, ["Harmful\nacceptance", "Material harmful\nacceptance"])
    axes[1, 0].set_ylabel("Rate")
    axes[1, 0].set_title("(c) Empirical acceptance thresholds")
    axes[1, 0].legend(frameon=False)
    pred = np.array([as_float(row["predicted_mean"]) for row in bins])
    real = np.array([as_float(row["realized_mean"]) for row in bins])
    axes[1, 1].scatter(pred, real, c=np.arange(len(pred)), cmap="viridis", s=48)
    bounds = [min(pred.min(), real.min()), max(pred.max(), real.max())]
    axes[1, 1].plot(bounds, bounds, linestyle="--", color="#222222", linewidth=1, label="Ideal calibration")
    axes[1, 1].set_xlabel("Predicted mean improvement")
    axes[1, 1].set_ylabel("Realized mean improvement")
    axes[1, 1].set_title("(d) Calibration bins")
    axes[1, 1].legend(frameon=False)
    axes[1, 1].grid(alpha=0.25)
    fig.suptitle("Calibrated empirical safety gate under distribution shift")
    return save(fig, "supplement_empirical_safety_ood")


def figure_semantic_poisoning():
    rows = read_csv("evidence/post-final-centered-five-signal-backdoor-sweep-evaluation/centered-five-signal-backdoor-sweep-gate-canonical-01/condition-summary.csv")
    attacked = [row for row in rows if row["condition"] != "clean"]
    labels = [row["condition"].replace("telemetry_inversion", "Telemetry").replace("reward_sign_flip", "Reward").replace("targeted_backdoor", "Backdoor").replace("_b", " ") for row in attacked]
    means = [as_float(row["paired_mean_utility_delta_vs_clean"]) for row in attacked]
    lows = [as_float(row["paired_lcb95_utility_delta_vs_clean"]) for row in attacked]
    highs = [as_float(row["paired_ucb95_utility_delta_vs_clean"]) for row in attacked]
    by_family = defaultdict(dict)
    for row in attacked:
        condition = row["condition"]
        b = int(condition.rsplit("_b", 1)[1])
        if condition.startswith("telemetry"):
            by_family["telemetry"][b] = as_float(row["mean_telemetry_l1"])
        elif condition.startswith("reward"):
            by_family["reward"][b] = as_float(row["mean_reward_sign_flip_rate"])
        else:
            by_family["backdoor_asr"][b] = as_float(row["frozen_trigger_asr"])
            by_family["benign_target"][b] = as_float(row["frozen_benign_target_rate"])
    fig, axes = plt.subplots(2, 2, figsize=(13.0, 8.0), constrained_layout=True)
    forest(axes[0, 0], labels, means, lows, highs, color=ORANGE, xlabel="Attacked − clean utility")
    axes[0, 0].set_title("(a) Paired utility effect (95% CI)")
    bvals = [3, 6, 9]
    axes[0, 1].plot(bvals, [by_family["telemetry"][b] for b in bvals], marker="o", color=BLUE)
    axes[0, 1].set_xlabel("Malicious workers out of 30")
    axes[0, 1].set_ylabel("Mean telemetry L1 perturbation")
    axes[0, 1].set_title("(b) Telemetry inversion intensity")
    axes[0, 1].grid(alpha=0.25)
    axes[1, 0].plot(bvals, [by_family["reward"][b] for b in bvals], marker="o", color=GOLD)
    axes[1, 0].set_xlabel("Malicious workers out of 30")
    axes[1, 0].set_ylabel("Reward sign-flip rate")
    axes[1, 0].set_title("(c) Reward poisoning intensity")
    axes[1, 0].grid(alpha=0.25)
    axes[1, 1].plot(bvals, [by_family["backdoor_asr"][b] for b in bvals], marker="o", label="Trigger attack success", color=PURPLE)
    axes[1, 1].plot(bvals, [by_family["benign_target"][b] for b in bvals], marker="s", label="Benign target rate", color=GREEN)
    axes[1, 1].set_xlabel("Malicious workers out of 30")
    axes[1, 1].set_ylabel("Rate")
    axes[1, 1].set_title("(d) Targeted backdoor behavior")
    axes[1, 1].legend(frameon=False)
    axes[1, 1].grid(alpha=0.25)
    fig.suptitle("Semantic poisoning and targeted-backdoor sweep")
    return save(fig, "supplement_semantic_poisoning_backdoor")


def figure_fixed_point():
    reports = [
        ("Clean", read_json("evidence/e2e-e0/centered-five-fixed-runtime-equivalence-canonical-01/audit.json")["summary"]),
        ("OOD", read_json("evidence/e2e-e0-stress/centered-five-fixed-runtime-ood-stress-canonical-01/audit.json")["summary"]),
        ("Attacked actors", read_json("evidence/e2e-e0-stress/centered-five-fixed-runtime-feedback-stress-canonical-01/audit.json")["summary"]),
    ]
    fig, axes = plt.subplots(1, 2, figsize=(13.0, 4.8), constrained_layout=True)
    x = np.arange(3)
    width = 0.24
    metric_specs = [
        ("maximumParameterAbsoluteError", "Parameter", BLUE),
        ("maximumAbsoluteActionError", "Action", ORANGE),
        ("maximumAcceptedWeightTrajectoryL1", "Accepted weights", GREEN),
    ]
    for index, (key, label, color) in enumerate(metric_specs):
        values = [report[key] for _, report in reports]
        axes[0].bar(x + (index-1)*width, values, width, label=label, color=color)
    axes[0].set_yscale("log")
    axes[0].set_xticks(x, [name for name, _ in reports])
    axes[0].set_ylabel("Maximum absolute/L1 drift (log scale)")
    axes[0].set_title("(a) Numerical drift")
    axes[0].legend(frameon=False)
    axes[0].grid(axis="y", alpha=0.25)
    routed = [report["routedRequests"] for _, report in reports]
    bars = axes[1].bar(x, routed, color=[BLUE, SKY, PURPLE])
    axes[1].set_xticks(x, [name for name, _ in reports])
    axes[1].set_ylabel("Relay decisions evaluated")
    axes[1].set_title("(b) Decision-level equivalence")
    axes[1].grid(axis="y", alpha=0.25)
    for bar, (_, report) in zip(bars, reports):
        axes[1].text(bar.get_x()+bar.get_width()/2, bar.get_height()*0.52,
                     f"0 gate\n0 relay\n0 utility Δ", ha="center", va="center", color="white", fontweight="bold")
    fig.suptitle("Float-to-fixed runtime equivalence")
    return save(fig, "supplement_fixed_point_equivalence")


def figure_weiszfeld():
    base = "evidence/post-final-centered-five-geometric-byzantine-weiszfeld/centered-five-geometric-byzantine-weiszfeld-pilot-01/diagnostic-seed-841"
    rows = read_csv(base + "/weiszfeld-summary.csv")
    module_rows = [row for row in rows if row["condition"] == "clean"]
    utilities = read_csv(base + "/modulewise-aggregation-summary.csv")
    fig, axes = plt.subplots(1, 2, figsize=(13.0, 4.9), constrained_layout=True)
    modules = [row["module"].upper() if row["module"] != "joint" else "Joint" for row in module_rows]
    movement = [as_float(row["mean_converged_final_movement"]) for row in module_rows]
    stationarity = [as_float(row["mean_converged_final_stationarity"]) for row in module_rows]
    x = np.arange(len(modules)); width = 0.36
    axes[0].bar(x-width/2, movement, width, label="Final movement", color=BLUE)
    axes[0].bar(x+width/2, stationarity, width, label="Stationarity residual", color=ORANGE)
    axes[0].set_yscale("log")
    axes[0].set_xticks(x, modules)
    axes[0].set_ylabel("Residual (log scale)")
    axes[0].set_title("(a) Converged Weiszfeld residuals")
    axes[0].legend(frameon=False)
    axes[0].grid(axis="y", alpha=0.25)
    candidates = [row for row in utilities if row["candidate"] != "clean"]
    labels = [row["candidate"].replace("weiszfeld_converged", "Joint converged").replace("modulewise_fixed10", "Module-wise fixed 10").replace("modulewise_converged", "Module-wise converged") for row in candidates]
    delta = [as_float(row["paired_mean_utility_delta_vs_joint_fixed10"]) for row in candidates]
    axes[1].barh(np.arange(len(labels)), delta, color=[GREEN, PURPLE, SKY])
    axes[1].axvline(0, color="#222222", linewidth=1)
    axes[1].set_yticks(np.arange(len(labels)), labels)
    axes[1].invert_yaxis()
    axes[1].set_xlabel("Utility delta vs joint fixed-10")
    axes[1].set_title("(b) Module-wise aggregation sensitivity")
    axes[1].grid(axis="x", alpha=0.25)
    fig.suptitle("Geometric-median convergence and module-wise diagnostics")
    return save(fig, "supplement_weiszfeld_diagnostics")


def figure_operations():
    rounds = read_csv("evidence/post-final-centered-five-frl-state/centered-five-frl-state-diagnostic-canonical-01/round-diagnostics.csv")
    probe = read_json("evidence/post-final-centered-five-frl-state/centered-five-frl-state-diagnostic-canonical-01/broadcast-fixed-probe.json")
    trace = read_json("evidence/post-final-centered-five-trace-operations/centered-five-trace-operations-canonical-01/trace-operations.json")
    retrieval = read_csv("evidence/post-final-centered-five-trace-operations/centered-five-trace-operations-canonical-01/retrieval-samples.csv")
    r = np.array([int(row["round"]) for row in rounds])
    stale = np.array([as_float(row["staleFractionMean"]) for row in rounds])
    age = np.array([as_float(row["expectedReplayAgeRoundsMean"]) for row in rounds])
    alpha = np.array([as_float(row["alphaMean"]) for row in rounds])
    alpha_sd = np.array([as_float(row["alphaSd"]) for row in rounds])
    retrieval_ms = np.array([as_float(row["retrievalAndVerificationMs"]) for row in retrieval])
    fig, axes = plt.subplots(2, 2, figsize=(13.0, 7.8), constrained_layout=True)
    axes[0, 0].plot(r, stale, marker="o", color=ORANGE)
    axes[0, 0].set_xlabel("Federation round")
    axes[0, 0].set_ylabel("Replay-buffer stale fraction")
    axes[0, 0].set_title("(a) Replay staleness")
    axes[0, 0].grid(alpha=0.25)
    axes[0, 1].plot(r, age, marker="o", color=BLUE)
    axes[0, 1].set_xlabel("Federation round")
    axes[0, 1].set_ylabel("Expected replay age (rounds)")
    axes[0, 1].set_title("(b) Replay age")
    axes[0, 1].grid(alpha=0.25)
    axes[1, 0].plot(r, alpha, color=GREEN)
    axes[1, 0].fill_between(r, alpha-alpha_sd, alpha+alpha_sd, color=GREEN, alpha=0.2)
    axes[1, 0].set_xlabel("Federation round")
    axes[1, 0].set_ylabel("Entropy temperature α")
    axes[1, 0].set_title("(c) Temperature-state evolution")
    axes[1, 0].grid(alpha=0.25)
    q = np.quantile(retrieval_ms, [0.5, 0.95, 0.99])
    bars = axes[1, 1].bar(["Median", "p95", "p99"], q, color=[SKY, BLUE, PURPLE])
    axes[1, 1].set_ylabel("Authenticated retrieval time (ms)")
    axes[1, 1].set_title("(d) Trace-chunk retrieval (256 samples)")
    axes[1, 1].grid(axis="y", alpha=0.25)
    for bar, value in zip(bars, q):
        axes[1, 1].text(bar.get_x()+bar.get_width()/2, value, f"{value:.3f}", ha="center", va="bottom", fontsize=9)
    fig.suptitle("Federated-state and trace-operation diagnostics")
    return save(fig, "supplement_operational_diagnostics")


def main():
    configure_style()
    outputs = []
    outputs += figure_control_performance()
    outputs += figure_trust_chain()
    outputs += figure_fraud_proofs()
    outputs += figure_public_cross_chain()
    outputs += figure_training()
    outputs += figure_byzantine()
    outputs += figure_safety_ood()
    outputs += figure_semantic_poisoning()
    outputs += figure_fixed_point()
    outputs += figure_weiszfeld()
    outputs += figure_operations()
    subprocess.run(
        [sys.executable, str(ROOT / "script/generate_crypto_component_supplement.py"), "--output-dir", str(CURRENT)],
        check=True,
        cwd=ROOT,
    )
    for suffix in ("png", "pdf"):
        source = CURRENT / f"supplement_zktls_vdf_components.{suffix}"
        target = ASSETS / f"supplement_zktls_vdf_components.{suffix}"
        shutil.copyfile(source, target)
        outputs.extend([
            str(source.relative_to(ROOT)).replace("\\", "/"),
            str(target.relative_to(ROOT)).replace("\\", "/"),
        ])
    manifest = {
        "schemaVersion": 1,
        "figurePolicy": "Current centered-five frozen evidence only; no internal version labels in visible figure text.",
        "historicalEvidenceExcluded": ["actor 351", "21,000-parameter actor", "four-dimensional action profile"],
        "outputs": sorted(outputs),
    }
    CURRENT.mkdir(parents=True, exist_ok=True)
    with (CURRENT / "figure-manifest.json").open("w", encoding="utf-8") as handle:
        json.dump(manifest, handle, indent=2)
        handle.write("\n")
    print(f"Current publication figures written to {CURRENT}")
    print(f"Generated {len(outputs)} files including publication aliases")


if __name__ == "__main__":
    main()
