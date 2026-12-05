#!/usr/bin/env python3
"""Generate the final held-out statistical evidence figure and summary table.

The generator reads only the frozen canonical gate and its raw policy/robustness
tables. Visible figure text deliberately omits internal phase and release names.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import shutil
from collections import defaultdict
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import FuncFormatter
import numpy as np


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_EVIDENCE = (
    ROOT
    / "evidence"
    / "review-phase11-final-statistics"
    / "intrinsic-four-final-statistical-expansion-canonical-01"
)
DEFAULT_ALIGNMENT_EVIDENCE = (
    ROOT
    / "evidence"
    / "review-phase11-mpc-rate-alignment-audit"
    / "intrinsic-four-mpc-rate-init-factorial-01"
)
DEFAULT_OUTPUT = ROOT / "assets" / "current"
STEM = "final_statistical_evidence"
PNG_DPI = 300

BLUE = "#0072B2"
ORANGE = "#D55E00"
GREEN = "#009E73"
SKY = "#56B4E9"
PURPLE = "#CC79A7"
GRAY = "#666666"
LIGHT = "#D9E2EC"


def read_json(path: Path):
    with path.open("r", encoding="utf-8-sig") as handle:
        return json.load(handle)


def read_csv(path: Path):
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def close(left: float, right: float, tolerance: float = 1e-12) -> bool:
    return math.isclose(left, right, rel_tol=0.0, abs_tol=tolerance)


def validate_raw_evidence(gate, policy_rows, robustness_rows) -> dict:
    if gate.get("smoke") is not False:
        raise ValueError("Refusing non-canonical or smoke evidence")

    by_policy = defaultdict(list)
    for row in policy_rows:
        by_policy[row["policy"]].append(float(row["constrainedUtility"]))
    expected_policies = {
        "charon",
        "charon_no_gate",
        "continuous_refined_static",
        "finite_causal_mpc",
        "byzpg_inspired",
        "objective_equal_transitions",
    }
    if set(by_policy) != expected_policies:
        raise ValueError(f"Unexpected policy set: {sorted(by_policy)}")
    if len(policy_rows) != 14_400 or any(len(rows) != 2_400 for rows in by_policy.values()):
        raise ValueError("Expected 14,400 policy cells, with 2,400 cells per policy")

    charon_mean = float(np.mean(by_policy["charon"]))
    raw_contrasts = {
        "charon_minus_continuous_refined_static": charon_mean
        - float(np.mean(by_policy["continuous_refined_static"])),
        "charon_minus_finite_causal_mpc": charon_mean
        - float(np.mean(by_policy["finite_causal_mpc"])),
        "charon_minus_byzpg_inspired": charon_mean
        - float(np.mean(by_policy["byzpg_inspired"])),
        "charon_minus_objective_equal_transitions": charon_mean
        - float(np.mean(by_policy["objective_equal_transitions"])),
    }
    for key, raw_value in raw_contrasts.items():
        if not close(raw_value, float(gate["contrasts"][key]["estimate"])):
            raise ValueError(f"Gate/raw policy mismatch for {key}")

    by_operator = defaultdict(list)
    by_operator_attack = defaultdict(list)
    for row in robustness_rows:
        value = float(row["relay_selection_disagreement"])
        by_operator[row["operator"]].append(value)
        by_operator_attack[(row["operator"], row["attack"])].append(value)
    if len(robustness_rows) != 14_400:
        raise ValueError("Expected 14,400 terminal robustness rows")
    if set(by_operator) != {"fedavg", "weiszfeld_10"}:
        raise ValueError(f"Unexpected robustness operators: {sorted(by_operator)}")
    for operator, rows in by_operator.items():
        raw_mean = float(np.mean(rows))
        gate_mean = float(gate["terminalRoundRobustness"]["operators"][operator]["meanRelayDisagreement"])
        if not close(raw_mean, gate_mean):
            raise ValueError(f"Gate/raw robustness mismatch for {operator}")

    return {
        "rawPolicyContrasts": raw_contrasts,
        "attackMeans": {
            f"{operator}:{attack}": float(np.mean(values))
            for (operator, attack), values in sorted(by_operator_attack.items())
        },
    }


def interval(entry):
    return float(entry["estimate"]), float(entry["lower"]), float(entry["upper"])


def configure_style() -> None:
    plt.rcParams.update(
        {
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
        }
    )


def validate_alignment(gate, alignment) -> None:
    if alignment.get("decision") != "PHASE11A_RATE_ALIGNED_MPC_NON_INFERIOR_PASS":
        raise ValueError("Unexpected Phase-11A decision")
    reproduction = alignment["reproduction"]
    original = gate["contrasts"]["charon_minus_finite_causal_mpc"]
    reproduced = reproduction["charonMinusMpc"]
    for key in ("estimate", "lower", "upper", "confidence"):
        if not close(float(original[key]), float(reproduced[key])):
            raise ValueError(f"Phase-11A did not reproduce Phase 11 for {key}")
    if float(reproduction["maximumAbsoluteCellUtilityError"]) != 0:
        raise ValueError("Phase-11A cell reproduction is not exact")
    if int(reproduction["maximumRelaySequenceDisagreement"]) != 0:
        raise ValueError("Phase-11A relay-sequence reproduction is not exact")
    if alignment.get("fairPrimaryBranch") != "B" or alignment.get("fairPrimaryClassification") != "PASS_NON_INFERIOR":
        raise ValueError("Unexpected fair primary branch/classification")


def policy_panel(ax, gate, alignment) -> None:
    rows = [
        ("Refined static", "charon_minus_continuous_refined_static", BLUE),
        ("Finite MPC\n(rate 4, matched authority)", "alignment_B", GREEN),
        ("Finite MPC\n(rate 8, sensitivity)", "charon_minus_finite_causal_mpc", ORANGE),
        ("ByzPG-inspired\nRFA-SAC", "charon_minus_byzpg_inspired", SKY),
        ("Objective\nequal-transitions", "charon_minus_objective_equal_transitions", PURPLE),
    ]
    y = np.arange(len(rows))
    for index, (_, key, color) in enumerate(rows):
        entry = alignment["charonMinusMpc"]["charon_minus_B"] if key == "alignment_B" else gate["contrasts"][key]
        estimate, low, high = interval(entry)
        ax.errorbar(
            estimate,
            index,
            xerr=np.array([[estimate - low], [high - estimate]]),
            fmt="o",
            markersize=6.5,
            capsize=3.5,
            linewidth=1.7,
            color=color,
        )
    ax.axvline(0, color="#222222", linewidth=1)
    ax.set_yticks(y, [row[0] for row in rows])
    ax.invert_yaxis()
    ax.set_xlim(-0.0142, 0.0162)
    ax.xaxis.set_major_formatter(FuncFormatter(lambda x, _: f"{x:+.3f}"))
    ax.set_xlabel("CHARON − comparator constrained utility")
    ax.set_title("(a)", fontweight="bold")
    ax.grid(axis="x", alpha=0.25)


def gate_panel(ax, gate) -> None:
    entries = [
        ("Constrained\nutility", gate["gateRisk"]["utility"], BLUE),
        ("Operational\nviolation", gate["gateRisk"]["aggregateOperationalViolation"], GREEN),
    ]
    for index, (_, entry, color) in enumerate(entries):
        estimate, low, high = interval(entry)
        estimate, low, high = (10_000 * value for value in (estimate, low, high))
        ax.errorbar(
            index,
            estimate,
            yerr=np.array([[estimate - low], [high - estimate]]),
            fmt="o",
            markersize=7,
            capsize=4,
            linewidth=1.8,
            color=color,
        )
    ax.axhline(0, color="#222222", linewidth=1)
    ax.set_xticks(range(len(entries)), [entry[0] for entry in entries])
    ax.set_ylabel("Current gate − no gate (×10⁻⁴)")
    ax.set_title("(b)", fontweight="bold")
    ax.grid(axis="y", alpha=0.25)


def robustness_panel(ax, gate, attack_means) -> None:
    attacks = [
        ("model_replacement", "Model\nreplacement", ORANGE),
        ("normalized", "Normalized", PURPLE),
        ("min_max", "Adaptive\nmin-max", BLUE),
    ]
    x = np.array([0.0, 1.0])
    for attack, label, color in attacks:
        values = np.array(
            [attack_means[f"fedavg:{attack}"], attack_means[f"weiszfeld_10:{attack}"]]
        ) * 100
        ax.plot(x, values, marker="o", markersize=5.5, linewidth=1.4, color=color, label=label.replace("\n", " "))
    overall = gate["terminalRoundRobustness"]["operators"]
    overall_values = np.array(
        [overall["fedavg"]["meanRelayDisagreement"], overall["weiszfeld_10"]["meanRelayDisagreement"]]
    ) * 100
    ax.plot(x, overall_values, marker="D", markersize=6.5, linewidth=2.4, color="#222222", label="Attack macro")
    contrast = gate["terminalRoundRobustness"]["contrasts"]["weiszfeld_minus_fedavg_relay_disagreement"]
    ax.text(
        0.97,
        0.94,
        f"macro difference: {100 * contrast['estimate']:+.2f} pp\n"
        f"95% CI [{100 * contrast['lower']:+.2f}, {100 * contrast['upper']:+.2f}]",
        transform=ax.transAxes,
        ha="right",
        va="top",
        fontsize=7,
        color="#222222",
    )
    ax.set_xticks(x, ["FedAvg", "Weiszfeld-10"])
    ax.set_xlim(-0.18, 1.18)
    ax.set_ylabel("Relay-selection disagreement (%)")
    ax.set_title("(c)", fontweight="bold")
    ax.grid(axis="y", alpha=0.25)
    ax.legend(frameon=False, loc="upper center", bbox_to_anchor=(0.5, -0.17), ncol=2)


def build_figure(gate, alignment, validation):
    fig, axes = plt.subplots(1, 3, figsize=(7.15, 2.75), constrained_layout=True)
    policy_panel(axes[0], gate, alignment)
    gate_panel(axes[1], gate)
    robustness_panel(axes[2], gate, validation["attackMeans"])
    return fig


def summary_rows(gate, alignment):
    rows = []
    policy_labels = [
        ("policy", "CHARON - refined static", "charon_minus_continuous_refined_static", "constrained utility"),
        ("policy", "CHARON - finite causal MPC (rate 8 sensitivity)", "charon_minus_finite_causal_mpc", "constrained utility"),
        ("policy", "CHARON - ByzPG-inspired RFA-SAC", "charon_minus_byzpg_inspired", "constrained utility"),
        ("policy", "CHARON - objective equal-transitions", "charon_minus_objective_equal_transitions", "constrained utility"),
    ]
    for family, label, key, endpoint in policy_labels:
        entry = gate["contrasts"][key]
        rows.append((family, label, endpoint, entry["estimate"], entry["lower"], entry["upper"], entry["confidence"]))
    entry = alignment["charonMinusMpc"]["charon_minus_B"]
    rows.insert(1, ("policy", "CHARON - finite causal MPC (rate 4 matched authority)", "constrained utility", entry["estimate"], entry["lower"], entry["upper"], entry["confidence"]))
    for label, key in [("Current gate - no gate", "utility"), ("Current gate - no gate", "aggregateOperationalViolation")]:
        entry = gate["gateRisk"][key]
        endpoint = "constrained utility" if key == "utility" else "aggregate operational violation"
        rows.append(("empirical_gate", label, endpoint, entry["estimate"], entry["lower"], entry["upper"], entry["confidence"]))
    entry = gate["terminalRoundRobustness"]["contrasts"]["weiszfeld_minus_fedavg_relay_disagreement"]
    rows.append(("robustness", "Weiszfeld-10 - FedAvg", "relay-selection disagreement", entry["estimate"], entry["lower"], entry["upper"], entry["confidence"]))
    entry = gate["terminalRoundRobustness"]["contrasts"]["weiszfeld_minus_fedavg_clean_utility"]
    rows.append(("robustness", "Weiszfeld-10 - FedAvg", "clean constrained utility", entry["estimate"], entry["lower"], entry["upper"], entry["confidence"]))
    return rows


def write_table(path: Path, gate, alignment) -> None:
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.writer(handle, lineterminator="\n")
        writer.writerow(["family", "contrast", "endpoint", "estimate", "ci_low", "ci_high", "confidence"])
        writer.writerows(summary_rows(gate, alignment))


def write_provenance(path: Path, evidence: Path, alignment_evidence: Path, source_hashes: dict, validation: dict) -> None:
    contents = f"""# Final statistical evidence figure

Caption: Held-out comparison of CHARON with static, matched-authority and
stronger-rate causal MPC, an objective equal-transitions diagnostic, and an
independently trained learned comparator; the retained empirical gate's utility/risk
trade-off; and terminal-round relay-selection disagreement under three
representative model-update attacks. Points are paired estimates and interval
bars are frozen confidence intervals. Policy intervals are Bonferroni-adjusted
98.3333% intervals; the objective equal-transitions diagnostic and the
gate/robustness intervals are 95% intervals. The rate-4 MPC comparison is the
matched-authority primary comparison under the previously frozen -0.003
non-inferiority margin; the adverse rate-8 result remains visible as a
stronger-comparator sensitivity.

Data provenance: generated directly from the frozen gate plus raw policy-cell
and terminal-robustness tables in `{evidence.relative_to(ROOT).as_posix()}`.
The generator validates 14,400 policy rows (2,400 per policy), 14,400
robustness rows, all raw policy point estimates, and both raw operator means
against the gate before writing any artifact.
The generator also validates exact reproduction of the original finite-MPC
branch against `{alignment_evidence.relative_to(ROOT).as_posix()}` before adding
the rate-aligned branch.

Source SHA-256:

- `gate.json`: `{source_hashes['gate.json']}`
- `policy-cells.csv`: `{source_hashes['policy-cells.csv']}`
- `terminal-robustness.csv`: `{source_hashes['terminal-robustness.csv']}`
- `Phase-11A gate.json`: `{source_hashes['phase11a-gate.json']}`

Regenerate from the repository root (the wrapper selects a compatible Python
runtime without changing package metadata):

```powershell
node script/run-review-final-statistical-evidence.js
```

Outputs: `{STEM}.png`, `{STEM}.pdf`, and `{STEM}.csv` in both `assets/current/`
and `assets/`. Visible figure text intentionally excludes internal protocol or
release identifiers. The figure reports estimates and intervals rather than a
PASS/BOUND dashboard; interpretation remains in the protocol/results text.
"""
    path.write_text(contents, encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--evidence-dir", type=Path, default=DEFAULT_EVIDENCE)
    parser.add_argument("--alignment-evidence-dir", type=Path, default=DEFAULT_ALIGNMENT_EVIDENCE)
    parser.add_argument("--output-dir", type=Path, default=DEFAULT_OUTPUT)
    args = parser.parse_args()

    evidence = args.evidence_dir.resolve()
    alignment_evidence = args.alignment_evidence_dir.resolve()
    output = args.output_dir.resolve()
    sources = {
        "gate.json": evidence / "gate.json",
        "policy-cells.csv": evidence / "policy-cells.csv",
        "terminal-robustness.csv": evidence / "terminal-robustness.csv",
    }
    for path in sources.values():
        if not path.is_file():
            raise FileNotFoundError(path)
    alignment_gate_path = alignment_evidence / "gate.json"
    if not alignment_gate_path.is_file():
        raise FileNotFoundError(alignment_gate_path)

    gate = read_json(sources["gate.json"])
    policy_rows = read_csv(sources["policy-cells.csv"])
    robustness_rows = read_csv(sources["terminal-robustness.csv"])
    validation = validate_raw_evidence(gate, policy_rows, robustness_rows)
    alignment = read_json(alignment_gate_path)
    validate_alignment(gate, alignment)
    source_hashes = {name: sha256(path) for name, path in sources.items()}
    source_hashes["phase11a-gate.json"] = sha256(alignment_gate_path)

    configure_style()
    output.mkdir(parents=True, exist_ok=True)
    fig = build_figure(gate, alignment, validation)
    for suffix in ("png", "pdf"):
        fig.savefig(output / f"{STEM}.{suffix}", dpi=PNG_DPI, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    write_table(output / f"{STEM}.csv", gate, alignment)
    write_provenance(output / f"{STEM}.README.md", evidence, alignment_evidence, source_hashes, validation)

    alias_dir = ROOT / "assets"
    alias_dir.mkdir(parents=True, exist_ok=True)
    for suffix in ("png", "pdf", "csv", "README.md"):
        shutil.copyfile(output / f"{STEM}.{suffix}", alias_dir / f"{STEM}.{suffix}")

    print(f"Final statistical figure and table written to {output.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
