#!/usr/bin/env python3
"""Generate publication figures and exact tables for the Q1 revision ledger.

The generator reads frozen gates only.  It does not train, retune, or mutate any
evidence directory.  Visible titles omit internal run/version identifiers.
"""

from __future__ import annotations

import csv
import hashlib
import json
import math
import re
import shutil
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets" / "current"
PNG_DPI = 300

BLUE = "#0072B2"
SKY = "#56B4E9"
ORANGE = "#D55E00"
GREEN = "#009E73"
PURPLE = "#CC79A7"
YELLOW = "#E69F00"
GRAY = "#666666"

PATHS = {
    "p1": ROOT / "evidence/review-intrinsic-four/intrinsic-four-action-comparison-pilot-01/gate.json",
    "p2": ROOT / "evidence/review-phase2-static-fairness/intrinsic-four-static-baseline-fairness-development-01/gate.json",
    "p3": ROOT / "evidence/review-phase3-causal-fairness/intrinsic-four-objective-matched-causal-development-01/gate.json",
    "p4": ROOT / "evidence/review-phase4-attack-potency-r3/intrinsic-four-seven-attack-potency-pilot-01/gate.json",
    "p5": ROOT / "evidence/review-phase5-robust-aggregation-confirmation/intrinsic-four-robust-aggregation-confirmation-multiseed-01/gate.json",
    "p5n": ROOT / "evidence/review-phase5-noniid-sensitivity/intrinsic-four-noniid-sensitivity-multiseed-01/gate.json",
    "p6": ROOT / "evidence/review-phase6-gate-triage/intrinsic-four-gate-triage-multiactor-01/gate.json",
    "p7": ROOT / "evidence/review-phase7-external-trace-replay/intrinsic-four-external-trace-replay-heldout-r3-01/summary.json",
    "p8": ROOT / "evidence/review-phase8-optimistic-verification/intrinsic-four-optimistic-verification-audit-01/gate.json",
    "p9": ROOT / "evidence/review-phase9-independent-challenger/intrinsic-four-independent-challenger-canonical-02/gate.json",
    "p10": ROOT / "evidence/review-phase10-necessity-ablation/intrinsic-four-charon-necessity-ablation-canonical-01/gate.json",
    "p11": ROOT / "evidence/review-phase11-final-statistics/intrinsic-four-final-statistical-expansion-canonical-01/gate.json",
    "p11a": ROOT / "evidence/review-phase11-mpc-rate-alignment-audit/intrinsic-four-mpc-rate-init-factorial-01/gate.json",
}


def load_json(path: Path):
    with path.open("r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def close(a, b, tol=1e-12):
    return math.isclose(float(a), float(b), rel_tol=0, abs_tol=tol)


def validate(g):
    expected = {
        "p1": "INTRINSIC_FOUR_PILOT_PASS_REVIEW_BEFORE_FEDERATION",
        "p2": "STATIC_BASELINE_FAIRNESS_RESULTS_REPORTABLE",
        "p3": "OBJECTIVE_MATCHED_CAUSAL_RESULTS_REPORTABLE",
        "p4": "SEVEN_ATTACK_POTENCY_ESTABLISHED_ADVANCE_TO_PHASE5_ROBUST_AGGREGATION",
        "p5": "PHASE5_MULTI_SEED_CONFIRMATION_COMPLETE_RESULTS_REPORTABLE",
        "p5n": "PHASE5_NONIID_SENSITIVITY_COMPLETE_RESULTS_REPORTABLE",
        "p6": "PHASE6_GATE_TRIAGE_COMPLETE_RESULTS_REPORTABLE",
        "p8": "PHASE8_INTRINSIC_FOUR_OPTIMISTIC_VERIFICATION_AUDIT_PASS",
        "p9": "PHASE9_INDEPENDENT_CHALLENGER_LIFECYCLE_PASS",
        "p10": "PHASE10_CHARON_BINDING_NECESSITY_ABLATION_PASS",
        "p11": "PHASE11_FINAL_STATISTICAL_EXPANSION_REPORT_AND_NARROW_NO_RETUNING",
        "p11a": "PHASE11A_RATE_ALIGNED_MPC_NON_INFERIOR_PASS",
    }
    for key, decision in expected.items():
        if g[key].get("decision") != decision:
            raise ValueError(f"Unexpected {key} decision: {g[key].get('decision')}")
    if g["p7"].get("protocolVersion") != "review-phase7-external-trace-replay-r3":
        raise ValueError("Unexpected public-trace replay source")
    original = g["p11"]["contrasts"]["charon_minus_finite_causal_mpc"]
    reproduced = g["p11a"]["reproduction"]["charonMinusMpc"]
    for field in ("estimate", "lower", "upper", "confidence"):
        if not close(original[field], reproduced[field]):
            raise ValueError(f"Phase-11A reproduction mismatch: {field}")
    if g["p11a"]["reproduction"]["maximumAbsoluteCellUtilityError"] != 0:
        raise ValueError("Phase-11A is not an exact cell reproduction")


def style():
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


def save(fig, stem):
    for suffix in ("png", "pdf"):
        fig.savefig(OUT / f"{stem}.{suffix}", dpi=PNG_DPI, bbox_inches="tight", facecolor="white")
    plt.close(fig)


def ci_error(entry, low="low", high="high"):
    estimate = float(entry["estimate"])
    return estimate, np.array([[estimate - float(entry[low])], [float(entry[high]) - estimate]])


def methods_figure(g):
    fig, axes = plt.subplots(1, 3, figsize=(7.15, 2.55), constrained_layout=True)

    p1 = g["p1"]["utilityIntrinsicMinusCenteredFive"]
    axes[0].errorbar(p1["mean"], 0, xerr=[[p1["mean"] - p1["low"]], [p1["high"] - p1["mean"]]],
                     fmt="o", color=BLUE, capsize=4, linewidth=2)
    axes[0].axvline(0, color="#222", lw=1)
    axes[0].axvline(-0.003, color=ORANGE, lw=1.2, ls="--", label="NI margin")
    axes[0].set_yticks([0], ["Intrinsic 4D − redundant 5D"])
    axes[0].set_xlim(-0.0035, 0.0015)
    axes[0].set_xlabel("Constrained-utility difference")
    axes[0].set_title("(a)", fontweight="bold")
    axes[0].grid(axis="x", alpha=.25)
    axes[0].legend(frameon=False, loc="lower right")

    resolutions = g["p2"]["resolution"]
    names = ["Step 4", "Step 2", "Step 1", "Continuous"]
    base = float(resolutions[0]["assessmentMeanConstrainedUtility"])
    gains = [float(row["assessmentMeanConstrainedUtility"]) - base for row in resolutions]
    axes[1].bar(names, np.array(gains) * 1000, color=[GRAY, SKY, BLUE, GREEN])
    axes[1].axhline(0, color="#222", lw=1)
    axes[1].set_ylabel("Gain over step-4 static (×10⁻³)")
    axes[1].set_title("(b)", fontweight="bold")
    axes[1].grid(axis="y", alpha=.25)
    axes[1].tick_params(axis="x", rotation=18)

    policies = {row["policy"]: row for row in g["p3"]["summaries"]}
    keys = ["continuous_static", "finite_causal_mpc", "objective_equal_transitions", "objective_equal_wall"]
    labels = ["Refined\nstatic", "Finite\nMPC", "Objective\n(equal tx.)", "Objective\n(equal time)"]
    values = [float(policies[key]["constrainedUtility"]) for key in keys]
    axes[2].bar(labels, values, color=[GRAY, GREEN, BLUE, ORANGE])
    axes[2].tick_params(axis="x", rotation=34, labelsize=6.5)
    for label in axes[2].get_xticklabels():
        label.set_ha("right")
    axes[2].set_ylabel("Mean constrained utility")
    axes[2].set_title("(c)", fontweight="bold")
    axes[2].grid(axis="y", alpha=.25)

    return fig


def robustness_figure(g):
    fig, axes = plt.subplots(1, 3, figsize=(15.5, 5.0), constrained_layout=True)
    attacks = ["sign_flip", "model_replacement", "alie", "normalized", "low_norm_collusion", "min_max", "min_sum"]
    labels = ["Sign\nflip", "Model\nreplacement", "ALIE", "Normalized", "Low-norm", "Min-max", "Min-sum"]
    rows = {(row["defense"], row["attack"]): row for row in g["p4"]["summaries"]}
    undefended = [100 * float(rows[("arithmetic_mean_no_defense", attack)]["mean_relay_selection_disagreement"]) for attack in attacks]
    axes[0].bar(labels, undefended, color=ORANGE)
    axes[0].set_ylabel("Relay disagreement (%)")
    axes[0].set_title("(a) Undefended attack potency (9/30)")
    axes[0].tick_params(axis="x", rotation=24)
    axes[0].grid(axis="y", alpha=.25)

    operator_labels = {
        "fedavg": "FedAvg", "weiszfeld_10": "Weiszfeld-10", "coordinate_median": "Coord. median",
        "trimmed_mean_20": "Trimmed mean", "krum": "Krum", "multi_krum": "Multi-Krum",
        "median_l2_clipped_fedavg": "Clipped FedAvg",
    }
    operator_rows = g["p5"]["analysis"]["operatorRows"]
    x = np.arange(len(operator_rows))
    estimates = np.array([100 * float(row["estimate"]) for row in operator_rows])
    lower = np.array([100 * float(row["ci95Low"]) for row in operator_rows])
    upper = np.array([100 * float(row["ci95High"]) for row in operator_rows])
    axes[1].errorbar(x, estimates, yerr=[estimates - lower, upper - estimates], fmt="o", capsize=3, color=BLUE)
    axes[1].set_xticks(x, [operator_labels[row["operator"]] for row in operator_rows], rotation=35, ha="right")
    axes[1].set_ylabel("Relay disagreement (%)")
    axes[1].set_title("(b) Held-seed operator comparison")
    axes[1].grid(axis="y", alpha=.25)

    regimes = ["low", "current", "high"]
    private_rounds = [4, 8, 14]
    nrows = {(row["regime"], row["operator"]): row for row in g["p5n"]["analysis"]["regimeOperatorRows"]}
    for operator, color, marker in [("fedavg", ORANGE, "o"), ("weiszfeld_10", GREEN, "s"), ("multi_krum", PURPLE, "D")]:
        ys = np.array([100 * float(nrows[(regime, operator)]["estimate"]) for regime in regimes])
        lows = np.array([100 * float(nrows[(regime, operator)]["ci95Low"]) for regime in regimes])
        highs = np.array([100 * float(nrows[(regime, operator)]["ci95High"]) for regime in regimes])
        axes[2].errorbar(private_rounds, ys, yerr=[ys - lows, highs - ys], marker=marker, color=color, capsize=3, label=operator_labels[operator])
    axes[2].set_xticks(private_rounds)
    axes[2].set_xlabel("Private Non-IID rounds (of 20)")
    axes[2].set_ylabel("Relay disagreement (%)")
    axes[2].set_title("(c) Non-IID sensitivity")
    axes[2].grid(alpha=.25)
    axes[2].legend(frameon=False)

    fig.suptitle("Attack potency and robust aggregation")
    return fig


def gate_external_figure(g):
    fig, axes = plt.subplots(1, 3, figsize=(7.15, 2.65), constrained_layout=True)
    contrasts = {(row["contrast"], row["endpoint"]): row for row in g["p6"]["analysis"]["contrasts"]}
    variants = ["No gate", "Current gate", "Explicit hold"]
    utility = [0.0]
    violation = [0.0]
    utility_err = [[0.0], [0.0]]
    violation_err = [[0.0], [0.0]]
    for contrast_name in ("current_gate_minus_no_gate", "explicit_hold_minus_no_gate"):
        u = contrasts[(contrast_name, "constrained_utility")]
        v = contrasts[(contrast_name, "aggregate_operational_violation")]
        utility.append(float(u["estimate"]))
        violation.append(float(v["estimate"]))
        utility_err[0].append(float(u["estimate"]) - float(u["ci95Low"]))
        utility_err[1].append(float(u["ci95High"]) - float(u["estimate"]))
        violation_err[0].append(float(v["estimate"]) - float(v["ci95Low"]))
        violation_err[1].append(float(v["ci95High"]) - float(v["estimate"]))
    x = np.arange(3)
    axes[0].errorbar(x, np.array(utility) * 1000, yerr=np.array(utility_err) * 1000, fmt="o", color=BLUE, capsize=4)
    axes[0].axhline(0, color="#222", lw=1)
    axes[0].set_xticks(x, variants)
    axes[0].set_ylabel("Utility difference vs no gate (×10⁻³)")
    axes[0].set_title("(a)", fontweight="bold")
    axes[0].grid(axis="y", alpha=.25)

    axes[1].errorbar(x, np.array(violation) * 1000, yerr=np.array(violation_err) * 1000, fmt="o", color=GREEN, capsize=4)
    axes[1].axhline(0, color="#222", lw=1)
    axes[1].set_xticks(x, variants)
    axes[1].set_ylabel("Violation difference vs no gate (×10⁻³)")
    axes[1].set_title("(b)", fontweight="bold")
    axes[1].grid(axis="y", alpha=.25)

    trace_rows = [row for row in g["p7"]["telemetryAttackSummary"] if row["policy"] == "charon" and row["target_provider"] == "layerzero"]
    order = ["latency_cost_understatement", "reliability_inflation", "load_understatement", "delayed_telemetry", "collusion", "candidate_omission"]
    lookup = {row["condition"]: row for row in trace_rows}
    labels = ["Latency/cost", "Reliability", "Load", "Delayed", "Collusion", "Candidate\nomission"]
    deltas = [float(lookup[key]["mean_utility_delta"]) for key in order]
    changes = [100 * float(lookup[key]["attack_induced_choice_change_rate"]) for key in order]
    bars = axes[2].bar(np.arange(len(order)), deltas, color=PURPLE, alpha=.85)
    axes[2].axhline(0, color="#222", lw=1)
    axes[2].set_xticks(np.arange(len(order)), labels, rotation=20, ha="right")
    axes[2].set_ylabel("Realized utility change")
    axes[2].set_title("(c)", fontweight="bold")
    axes[2].grid(axis="y", alpha=.25)
    choice_axis = axes[2].twinx()
    choice_axis.plot(np.arange(len(order)), changes, color=ORANGE, marker="o", linewidth=1.5, label="Choice change")
    choice_axis.set_ylabel("Provider-choice change (%)", color=ORANGE)
    choice_axis.tick_params(axis="y", colors=ORANGE)
    choice_axis.spines["right"].set_visible(True)
    axes[2].legend(
        [bars, choice_axis.lines[0]],
        ["Utility change", "Choice change"],
        frameon=True,
        facecolor="white",
        framealpha=0.88,
        edgecolor="white",
        fontsize=7,
        loc="upper left",
        bbox_to_anchor=(0.02, 0.89),
        ncol=2,
        borderaxespad=0.0,
    )

    return fig


def write_csv(path: Path, header, rows):
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(header)
        writer.writerows(rows)


def phase_rows(g):
    return [
        ("1", "Intrinsic action space", "CANONICAL_SUPPLEMENT", g["p1"]["decision"], "4D non-inferior to redundant 5D"),
        ("2", "Static baseline fairness", "CANONICAL_SUPPLEMENT", g["p2"]["decision"], "Continuous refined static frozen"),
        ("3", "Causal optimizer audit", "CANONICAL_SUPPLEMENT", g["p3"]["decision"], "Finite MPC stronger under equal transitions"),
        ("4", "Attack potency", "DIAGNOSTIC_ONLY", g["p4"]["decision"], "Seven attacks semantically potent at 9/30"),
        ("5", "Robust aggregation", "CANONICAL_SUPPLEMENT", g["p5"]["decision"], "Weiszfeld and Multi-Krum difference inconclusive"),
        ("5N", "Non-IID sensitivity", "CANONICAL_SUPPLEMENT", g["p5n"]["decision"], "Weiszfeld persists across evaluated range"),
        ("6", "Empirical gate triage", "CANONICAL_SUPPLEMENT", g["p6"]["decision"], "Compensating empirical risk benefit"),
        ("7", "External trace replay", "CANONICAL_SUPPLEMENT", "PHASE7_R3_EXTERNAL_TRACE_REPLAY_COMPLETE_RESULTS_REPORTABLE", "Clean policy separation is null"),
        ("8", "Verification audit", "CANONICAL_SUPPLEMENT", g["p8"]["decision"], "Local arithmetic and commitment audit"),
        ("9", "Independent challenger", "CANONICAL_SUPPLEMENT", g["p9"]["decision"], "11/11 local independent-process cases"),
        ("10", "Binding necessity", "CANONICAL_SUPPLEMENT", g["p10"]["decision"], "0/120 vs 120/120 invalid acceptances"),
        ("11", "Final statistics", "CANONICAL_NARROWED", g["p11"]["decision"], "Original rate-8 NI gate failed"),
        ("11A", "MPC lineage audit", "CORRECTIVE_AUDIT", g["p11a"]["decision"], "Rate-4 NI passes; rate-8 remains adverse"),
    ]


def security_rows(g):
    return [
        ("Arithmetic vectors", "9 circuit / 9 contract", "Rows identical", "Local deterministic audit"),
        ("Live proof vector", "62,218 parameters", "3,889 blocks + 6 padding coordinates", "Intrinsic-four actor + Q1 + Q2"),
        ("Invalid arithmetic", "Witness/overflow/non-canonical", "Rejected", "No public-finality claim"),
        ("Worker authorization", "All signatures", "Verified", "Authorized graph only"),
        ("Independent challenger", "11/11 cases", "Invalid cancelled; honest finalized", "Distinct local processes/addresses"),
        ("Binding ablation", "120 invalid attempts/arm", "Bound 0 accepted; unbound 120 accepted", "Property ablation, not ACHERON reproduction"),
    ]


ACHERON_ROWS = [
    ("Relay eligibility + MAUT", "Conceptually shared", "v23-feasibility + ACHERON profile config", "Paper-derived static abstraction only"),
    ("Adaptive MAUT weights", "CHARON adds intrinsic-four SAC + gate", "SACResidualAgentV28 + environment", "Executable CHARON mechanism; no SAC novelty claim"),
    ("Federated robust learning", "Evaluated only for CHARON", "federated trainer + robust-aggregation audits", "Named attack/operator scope only"),
    ("Retry/provider execution", "Systems-level overlap; ACHERON lifecycle omitted", "public CHARON adapters; ACHERON profile evaluator", "No operational ACHERON comparison"),
    ("Economic/attestation assumptions", "Different trust and economic models", "Trust registry + attested adapter", "No equivalence to ACHERON market/staking"),
    ("Model-to-route binding", "CHARON property tested; unbound control", "Trust verifier/router + necessity ablation", "Necessity evidence; not claim about ACHERON"),
]


RESOURCE_ROWS = [
    ("Host/runtime", "Windows 10.0.26200; x64; Node 20.11.0; 16 logical CPUs; 16,870,006,784 B RAM", "Capacity, not peak use"),
    ("ML backend", "TensorFlow.js pure JavaScript", "No native tfjs-node/GPU telemetry"),
    ("Central training", "20 seeds; 60,000 learned transitions; 50,020 SAC batches", "6.10 summed job-h; 3.06 wall-h"),
    ("CHARON federation", "20 x 30 workers x 20 rounds; 180,000 transitions; 142,200 SAC batches", "11.93 summed job-h; 5.98 wall-h"),
    ("ByzPG-inspired training", "20 x 30 workers x 20 rounds; 180,000 transitions", "6.96 summed job-h; 2.65 wall-h"),
    ("Final evaluation", "14,400 policy cells; 180,000 decision rows; 14,400 robustness rows", "0.56 wall-h at parallelism 3"),
    ("End-to-end final campaign", "Approximately 12.26 wall-h", "Excludes smoke/debug runs"),
    ("MPC alignment audit", "480 comparator cells", "0.135 wall-h"),
    ("Local disk", "1,304.19 MiB for final campaign + MPC audit", "Before immutable packaging"),
    ("Peak RAM / peak VRAM", "NOT_CAPTURED", "Must not be inferred from host capacity"),
]


def md_table(header, rows):
    out = ["| " + " | ".join(header) + " |", "|" + "|".join(["---"] * len(header)) + "|"]
    for row in rows:
        out.append("| " + " | ".join(str(value).replace("|", "\\|") for value in row) + " |")
    return "\n".join(out)


def write_tables(g):
    phases = phase_rows(g)
    security = security_rows(g)
    write_csv(OUT / "q1_revision_phase_summary.csv", ["phase", "purpose", "status", "decision", "interpretation"], phases)
    write_csv(OUT / "q1_security_verification_table.csv", ["item", "workload", "result", "scope"], security)
    write_csv(OUT / "q1_acheron_overlap_table.csv", ["mechanism", "assumption_overlap", "code_path", "experimental_level"], ACHERON_ROWS)
    write_csv(OUT / "q1_experimental_resource_budget.csv", ["resource", "measured_or_exact_value", "boundary"], RESOURCE_ROWS)

    p11 = g["p11"]
    p11a = g["p11a"]
    main = [
        ("Refined static", p11["contrasts"]["charon_minus_continuous_refined_static"], "Superiority PASS"),
        ("Finite MPC, rate 4 matched authority", p11a["charonMinusMpc"]["charon_minus_B"], "NI PASS under previously frozen margin"),
        ("Finite MPC, rate 8 sensitivity", p11["contrasts"]["charon_minus_finite_causal_mpc"], "Original Phase-11 NI FAIL retained"),
        ("ByzPG-inspired RFA-SAC", p11["contrasts"]["charon_minus_byzpg_inspired"], "Superiority PASS; not exact reproduction"),
        ("Objective equal-transitions", p11["contrasts"]["charon_minus_objective_equal_transitions"], "Secondary adverse diagnostic"),
    ]
    main_rows = [(label, e["estimate"], e["lower"], e["upper"], e["confidence"], status) for label, e, status in main]
    write_csv(OUT / "q1_main_control_results.csv", ["comparator", "estimate", "ci_low", "ci_high", "confidence", "status"], main_rows)

    contents = "# Q1 revision exact tables\n\n"
    contents += "These tables are generated from frozen evidence. Binary engineering checks are tables rather than PASS/BOUND figures.\n\n"
    contents += "## Revision phase registry\n\n" + md_table(["Phase", "Purpose", "Status", "Decision", "Interpretation"], phases) + "\n\n"
    contents += "## Main control results\n\n" + md_table(["Comparator", "Estimate", "CI low", "CI high", "Confidence", "Status"], main_rows) + "\n\n"
    contents += "## Verification and necessity\n\n" + md_table(["Item", "Workload", "Result", "Scope"], security) + "\n\n"
    contents += "## CHARON–ACHERON overlap\n\n" + md_table(["Mechanism", "Assumption/overlap", "Code path", "Experimental level"], ACHERON_ROWS) + "\n\n"
    contents += "## Experimental resources\n\n" + md_table(["Resource", "Measured/exact value", "Boundary"], RESOURCE_ROWS) + "\n"
    (OUT / "q1_revision_tables.md").write_text(contents, encoding="utf-8")


def write_manifest(g):
    source_hashes = {key: sha256(path) for key, path in PATHS.items()}
    outputs = [
        "q1_methods_evidence.png", "q1_methods_evidence.pdf",
        "q1_robustness_evidence.png", "q1_robustness_evidence.pdf",
        "q1_gate_external_evidence.png", "q1_gate_external_evidence.pdf",
        "q1_revision_phase_summary.csv", "q1_security_verification_table.csv",
        "q1_acheron_overlap_table.csv", "q1_experimental_resource_budget.csv",
        "q1_main_control_results.csv", "q1_revision_tables.md",
    ]
    manifest = {
        "schemaVersion": 1,
        "purpose": "Q1 revision figures and exact tables from frozen Phase 1-11A evidence",
        "visibleVersionLabels": False,
        "trainingOrRetuningPerformed": False,
        "sourceSha256": source_hashes,
        "outputs": {name: sha256(OUT / name) for name in outputs},
        "figurePolicy": "Quantitative patterns are figures; binding/challenger/necessity outcomes are tables.",
    }
    (OUT / "q1_revision_figure_manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    readme = """# Q1 revision figure and table package

Generated only from frozen Phase 1–11A gates and summaries. No training,
retuning, seed replacement, or evidence mutation occurs. Visible figure titles
omit internal protocol/version/run identifiers.

Figures:

- `q1_methods_evidence`: intrinsic action correctness and comparator fairness. Panel (c) includes both the objective equal-transitions and objective equal-time diagnostics.
- `q1_robustness_evidence`: attack potency, aggregation operators, and Non-IID sensitivity.
- `q1_gate_external_evidence`: empirical gate trade-off and public-trace perturbation sensitivity.
- `final_statistical_evidence`: final control/gate/robustness figure, generated separately and including both rate-4 and rate-8 MPC.

Terminology for manuscript integration: use `Federated Controller Construction`
in Fig. 1, report Fig. 8 chart values as percentages, and label the associated
table column `Mean disagreement (fraction)`.

Engineering outcomes for arithmetic, challenger lifecycle, necessity binding,
ACHERON overlap, and resource accounting are emitted as exact tables rather
than PASS/BOUND dashboards.

Regenerate:

```powershell
node script/run-q1-revision-evidence.js
node script/run-review-final-statistical-evidence.js
```
"""
    (OUT / "q1_revision_evidence.README.md").write_text(readme, encoding="utf-8")


def main():
    for path in PATHS.values():
        if not path.is_file():
            raise FileNotFoundError(path)
    gates = {key: load_json(path) for key, path in PATHS.items()}
    validate(gates)
    OUT.mkdir(parents=True, exist_ok=True)
    style()
    save(methods_figure(gates), "q1_methods_evidence")
    save(robustness_figure(gates), "q1_robustness_evidence")
    save(gate_external_figure(gates), "q1_gate_external_evidence")
    write_tables(gates)
    write_manifest(gates)

    alias = ROOT / "assets"
    for path in OUT.glob("q1_*"):
        if path.is_file():
            shutil.copyfile(path, alias / path.name)
    print(f"Q1 revision evidence package written to {OUT.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
