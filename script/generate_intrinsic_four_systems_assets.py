"""Generate manuscript-facing systems assets for the frozen intrinsic-four controller."""
from __future__ import annotations

import csv
import json
import shutil
from datetime import datetime
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
CURRENT = ROOT / "assets" / "current"
PUBLIC = ROOT / "assets"
RUNS = [
    ("Base → Ethereum\nHyperlane", "evidence/intrinsic-four-public/intrinsic-four-public-base-ethereum-canonical-01/evidence.json", "Hyperlane"),
    ("Arbitrum → Base\nHyperlane", "evidence/intrinsic-four-public/intrinsic-four-public-arbitrum-base-canonical-01/evidence.json", "Hyperlane"),
    ("Base → Ethereum\n2-of-3 attested", "evidence/intrinsic-four-public/intrinsic-four-public-base-ethereum-attested-canonical-01/evidence.json", "Threshold-attested"),
]


def load(relative: str) -> dict:
    with (ROOT / relative).open(encoding="utf-8") as handle:
        return json.load(handle)


def time_value(value: str | None) -> datetime | None:
    if not value:
        return None
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def metrics(evidence: dict) -> tuple[float, float, int]:
    transactions = evidence.get("transactions", [])
    gas = sum(int(row.get("gasUsed", 0)) for row in transactions) / 1_000_000
    times = [time_value(row.get("blockTimestampUtc")) for row in transactions]
    times = [item for item in times if item]
    minutes = (max(times) - min(times)).total_seconds() / 60 if len(times) >= 2 else 0.0
    return gas, minutes, len(transactions)


def main() -> None:
    CURRENT.mkdir(parents=True, exist_ok=True)
    rows = []
    for label, relative, provider in RUNS:
        evidence = load(relative)
        gas, minutes, count = metrics(evidence)
        negative = evidence.get("negativeLifecycle", {})
        failure = evidence.get("failureCampaign", {})
        rows.append({
            "path_provider": label.replace("\n", " "),
            "provider_model": provider,
            "actor_seed": evidence["actor"]["algorithmSeed"],
            "actor_parameters": evidence["actor"]["parameterCount"],
            "action_coordinates": evidence["actor"]["actionCoordinates"],
            "route_status": evidence["route"]["status"],
            "destination_matched": evidence["provider"].get("destinationMatched", False),
            "recorded_transactions": count,
            "recorded_gas_millions": f"{gas:.3f}",
            "observed_lifecycle_minutes": f"{minutes:.2f}",
            "fraudulent_action_rejected": negative.get("badActionRejected", "not_applicable"),
            "missed_da_slashed": negative.get("missedDaSlashed", "not_applicable"),
            "insufficient_quorum_rejected": negative.get("insufficientQuorumRejected", "not_applicable"),
            "finality_policy": evidence.get("provider", {}).get("minimumConfirmations", "Hyperlane receipt acknowledgement"),
            "provider_fee_retry": failure.get("retryAfterProviderFeeRecoverySucceeded", "not_applicable"),
            "evidence_path": relative,
        })

    csv_path = CURRENT / "intrinsic_four_public_lifecycle_table.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=list(rows[0]))
        writer.writeheader(); writer.writerows(rows)
    md_path = CURRENT / "intrinsic_four_public_lifecycle_table.md"
    with md_path.open("w", encoding="utf-8") as handle:
        handle.write("# Intrinsic-four public lifecycle table\n\n")
        handle.write("Final frozen controller: actor seed 7031, 21,000 parameters, 4D intrinsic action.\n\n")
        handle.write("| Path/provider | Status | Destination matched | Tx gas (M) | Lifecycle span (min) | Negative/lifecycle evidence |\n|---|---:|---|---:|---:|---|\n")
        for row in rows:
            checks = []
            if row["fraudulent_action_rejected"] is True: checks.append("action reject")
            if row["missed_da_slashed"] is True: checks.append("missed-DA slash")
            if row["insufficient_quorum_rejected"] is True: checks.append("quorum reject")
            if row["provider_fee_retry"] is True: checks.append("fee-retry")
            handle.write(f"| {row['path_provider']} | {row['route_status']} | {row['destination_matched']} | {row['recorded_gas_millions']} | {row['observed_lifecycle_minutes']} | {', '.join(checks)} |\n")

    try:
        import matplotlib.pyplot as plt
    except ModuleNotFoundError:
        print("Table assets written; matplotlib is unavailable, so no PNG/PDF was emitted.")
        shutil.copyfile(csv_path, PUBLIC / csv_path.name); shutil.copyfile(md_path, PUBLIC / md_path.name)
        return

    plt.rcParams.update({
        "font.family": "serif", "font.serif": ["Times New Roman", "Times", "DejaVu Serif"],
        "font.size": 8, "axes.titlesize": 8, "axes.labelsize": 8,
        "xtick.labelsize": 7, "ytick.labelsize": 7, "legend.fontsize": 7,
        "pdf.fonttype": 42,
    })
    labels = ["Base\n→ Ethereum\nHyperlane", "Arbitrum\n→ Base\nHyperlane", "Base\n→ Ethereum\n2-of-3 attested"]
    gas = [float(row["recorded_gas_millions"]) for row in rows]
    span = [float(row["observed_lifecycle_minutes"]) for row in rows]
    colors = ["#7B5EA7", "#7B5EA7", "#2A9D74"]
    fig, axes = plt.subplots(1, 2, figsize=(7.15, 2.55), constrained_layout=True)
    axes[0].bar(range(3), span, color=colors); axes[0].set_xticks(range(3), labels)
    axes[0].set_ylabel("Observed lifecycle span (min)"); axes[0].set_title("(a)", fontweight="bold"); axes[0].grid(axis="y", alpha=.25)
    axes[1].bar(range(3), gas, color=colors); axes[1].set_xticks(range(3), labels)
    axes[1].set_ylabel("Recorded transaction gas (millions)"); axes[1].set_title("(b)", fontweight="bold"); axes[1].grid(axis="y", alpha=.25)
    for extension in ("png", "pdf"):
        target = CURRENT / f"scenario4_intrinsic_four_public_execution.{extension}"
        fig.savefig(target, dpi=300 if extension == "png" else None, bbox_inches="tight")
        shutil.copyfile(target, PUBLIC / target.name)
    plt.close(fig)
    shutil.copyfile(csv_path, PUBLIC / csv_path.name); shutil.copyfile(md_path, PUBLIC / md_path.name)
    print(f"Wrote {csv_path.relative_to(ROOT)} and intrinsic-four public execution figure")


if __name__ == "__main__":
    main()
