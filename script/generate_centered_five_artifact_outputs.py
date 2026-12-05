#!/usr/bin/env python3
"""Regenerate a compact table/figure package from frozen centered-five evidence only."""

from __future__ import annotations

import csv
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "metrics" / "centered_five_artifact"
ASSETS = ROOT / "assets"


def read_json(relative: str):
    with (ROOT / relative).open("r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def main():
    baseline = read_json("evidence/centered-five-final/centered-five-independent-baseline-final-01/gate.json")
    byzantine = read_json("evidence/centered-five-final/centered-five-geometric-feedback-final-01/gate.json")
    safe_gate = read_json("evidence/centered-five-final/centered-five-safe-gate-ood-final-01/summary.json")
    scenario3 = read_json("evidence/scenario3/scenario3-centered-five-geometric-median-fraud-proof-canonical-02/summary.json")
    scenario3_public = read_json("evidence/scenario3/scenario3-centered-five-geometric-median-testnet-canonical-01/manifest.json")

    OUT.mkdir(parents=True, exist_ok=True)
    ASSETS.mkdir(parents=True, exist_ok=True)
    rows = []
    for report in baseline["baselineReports"]:
        utility = report["primaryUtility"]
        rows.append({"family": "independent_baseline", "condition": report["baselineId"],
                     "estimate": utility["mean"], "low95": utility["low"], "high95": utility["high"]})
    for attack, interval in byzantine["bootstraps"]["attacks_vs_paired_clean"].items():
        rows.append({"family": "byzantine_9_of_30", "condition": attack,
                     "estimate": interval["mean"], "low95": interval["low"], "high95": interval["high"]})
    rows.extend([
        {"family": "empirical_safety_gate", "condition": "harmful_acceptance_rate",
         "estimate": safe_gate["harmfulAcceptanceRate"], "low95": "", "high95": ""},
        {"family": "empirical_safety_gate", "condition": "material_harmful_acceptance_rate",
         "estimate": safe_gate["materialHarmfulAcceptanceRate"], "low95": "", "high95": ""},
        {"family": "empirical_safety_gate", "condition": "utility_gate_minus_no_gate",
         "estimate": safe_gate["meanUtilityDeltaGateMinusNoGate"], "low95": "", "high95": ""},
        {"family": "empirical_safety_gate", "condition": "violation_gate_minus_no_gate",
         "estimate": safe_gate["meanViolationDeltaGateMinusNoGate"], "low95": "", "high95": ""},
    ])
    with (OUT / "centered_five_canonical_summary.csv").open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=["family", "condition", "estimate", "low95", "high95"])
        writer.writeheader(); writer.writerows(rows)

    plt.rcParams.update({"font.size": 9, "axes.titlesize": 10, "axes.labelsize": 9})
    fig, axes = plt.subplots(2, 2, figsize=(11.0, 7.0), constrained_layout=True)

    reports = baseline["baselineReports"]
    labels = ["SAC-Lagrangian", "ByzPG-inspired\nrobust FRL"]
    means = np.array([r["primaryUtility"]["mean"] for r in reports])
    lows = np.array([r["primaryUtility"]["low"] for r in reports])
    highs = np.array([r["primaryUtility"]["high"] for r in reports])
    axes[0, 0].errorbar(means, range(len(means)), xerr=np.vstack([means-lows, highs-means]),
                        fmt="o", capsize=4, color="#0072B2")
    axes[0, 0].axvline(0, color="black", linewidth=1)
    axes[0, 0].set_yticks(range(len(labels)), labels)
    axes[0, 0].set_xlabel("CHARON minus comparator utility")
    axes[0, 0].set_title("(a) Locked-final independent baselines (95% CI)")

    attacks = byzantine["bootstraps"]["attacks_vs_paired_clean"]
    attack_names = list(attacks)
    attack_means = np.array([attacks[name]["mean"] for name in attack_names])
    attack_lows = np.array([attacks[name]["low"] for name in attack_names])
    attack_highs = np.array([attacks[name]["high"] for name in attack_names])
    pretty = [name.replace("_", " ") for name in attack_names]
    axes[0, 1].errorbar(attack_means, range(len(pretty)),
                        xerr=np.vstack([attack_means-attack_lows, attack_highs-attack_means]),
                        fmt="o", capsize=3, color="#D55E00")
    axes[0, 1].axvline(0, color="black", linewidth=1)
    axes[0, 1].set_yticks(range(len(pretty)), pretty)
    axes[0, 1].set_xlabel("Attacked minus paired-clean utility")
    axes[0, 1].set_title("(b) Locked-final model-update attacks (9/30)")

    gate_labels = ["Harmful\nacceptance", "Material harmful\nacceptance"]
    gate_values = [safe_gate["harmfulAcceptanceRate"], safe_gate["materialHarmfulAcceptanceRate"]]
    axes[1, 0].bar(gate_labels, gate_values, color=["#E69F00", "#CC79A7"])
    axes[1, 0].axhline(safe_gate["thresholds"]["maximumHarmfulAcceptanceRate"],
                       color="#E69F00", linestyle="--", linewidth=1, label="harmful threshold")
    axes[1, 0].axhline(safe_gate["thresholds"]["maximumMaterialHarmfulAcceptanceRate"],
                       color="#CC79A7", linestyle=":", linewidth=1, label="material threshold")
    axes[1, 0].set_ylabel("Rate")
    axes[1, 0].set_title("(c) Calibrated empirical safety gate")
    axes[1, 0].legend(frameon=False, fontsize=8)

    proof_types = ["initial", "distance", "inverse", "coordinate"]
    local_gas = [scenario3["byType"][name]["registryResolutionGas"]["mean"] / 1000 for name in proof_types]
    public_gas = [scenario3_public["resolutionGas"][name]["mean"] / 1000 for name in proof_types]
    x = np.arange(len(proof_types)); width = 0.36
    axes[1, 1].bar(x-width/2, local_gas, width, label="Local EVM", color="#0072B2")
    axes[1, 1].bar(x+width/2, public_gas, width, label="Base Sepolia", color="#D55E00")
    axes[1, 1].set_xticks(x, [name.title() for name in proof_types], rotation=15)
    axes[1, 1].set_ylabel("Challenge + resolution gas (thousands)")
    axes[1, 1].set_title("(d) Current 62,732-parameter fraud-proof profile")
    axes[1, 1].legend(frameon=False, loc="lower center", ncol=2)

    fig.suptitle("CHARON centered-five canonical evidence", fontsize=13)
    for suffix in ("png", "pdf"):
        fig.savefig(ASSETS / f"centered_five_canonical_evidence.{suffix}", dpi=220, bbox_inches="tight")
    plt.close(fig)

    report = {
        "schemaVersion": 1,
        "sources": {
            "lockedFinalBaselines": baseline["runId"], "lockedFinalByzantine": byzantine["protocolVersion"],
            "lockedFinalSafeGate": safe_gate["runId"], "scenario3Local": scenario3["protocolVersion"],
            "scenario3Public": scenario3_public["runId"],
        },
        "claimBoundary": "Empirical systems evidence; no formal safe-RL, convergence, or public-reorg guarantee.",
        "outputs": ["centered_five_canonical_summary.csv", "assets/centered_five_canonical_evidence.png",
                    "assets/centered_five_canonical_evidence.pdf"],
    }
    with (OUT / "manifest.json").open("w", encoding="utf-8") as handle:
        json.dump(report, handle, indent=2); handle.write("\n")
    print(f"Centered-five artifact table/figure outputs written to {OUT}")


if __name__ == "__main__":
    main()
