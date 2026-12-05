"""Generate a clearly scoped standalone zkTLS/VDF supplementary benchmark figure."""

from __future__ import annotations

import argparse
import csv
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np


ROOT = Path(__file__).resolve().parents[1]


def bootstrap_mean(values: list[float], seed: int, samples: int = 10000) -> tuple[float, float, float]:
    array = np.asarray(values, dtype=float)
    rng = np.random.default_rng(seed)
    estimates = rng.choice(array, size=(samples, len(array)), replace=True).mean(axis=1)
    low, high = np.quantile(estimates, [0.025, 0.975])
    return float(array.mean()), float(low), float(high)


def read_measured_csv(path: Path, phase_column: str, phase_value: str) -> list[dict[str, str]]:
    with path.open(encoding="utf-8-sig", newline="") as handle:
        return [row for row in csv.DictReader(handle) if row[phase_column] == phase_value]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--output-dir", default=str(ROOT / "assets"))
    args = parser.parse_args()
    output = Path(args.output_dir)
    output.mkdir(parents=True, exist_ok=True)

    zktls_rows = read_measured_csv(
        ROOT / "evidence/zktls/reclaim-zktls-canonical-02/trials.csv", "phase", "measured")
    vdf_rows = read_measured_csv(
        ROOT / "evidence/scenario3/scenario3-vdfv2-optimized-canonical-01/vdf_trials.csv",
        "phase", "measurement")
    zktls_testnet = json.loads((ROOT / "evidence/zktls/reclaim-zktls-testnet-01/summary.json").read_text())
    vdf_testnet = json.loads((ROOT / "evidence/scenario3/scenario3-testnet-vdfv2-gas-01/testnet_gas_manifest.json").read_text())

    series = [
        ("zkTLS\ngeneration", [float(row["generationMs"]) / 1000 for row in zktls_rows]),
        ("zkTLS\noff-chain verify", [float(row["offchainVerificationMs"]) / 1000 for row in zktls_rows]),
        ("VDF\nevaluation", [float(row["evaluationTimeMs"]) / 1000 for row in vdf_rows]),
        ("VDF\nproof generation", [float(row["proofGenerationTimeMs"]) / 1000 for row in vdf_rows]),
        ("VDF\noff-chain verify", [float(row["offchainVerificationTimeMs"]) / 1000 for row in vdf_rows]),
    ]
    stats = [bootstrap_mean(values, 9500 + index) for index, (_, values) in enumerate(series)]
    means = np.array([item[0] for item in stats])
    lows = np.array([item[1] for item in stats])
    highs = np.array([item[2] for item in stats])

    fig, axes = plt.subplots(1, 2, figsize=(13.0, 5.0), gridspec_kw={"width_ratios": [1.45, 0.75]})
    ax = axes[0]
    colors = ["#2878B5", "#64A6D8", "#D55E00", "#E69F00", "#F2C14E"]
    x = np.arange(len(series))
    ax.bar(x, means, color=colors, width=0.72)
    ax.errorbar(x, means, yerr=np.vstack([means - lows, highs - means]), fmt="none",
                ecolor="#222222", capsize=4, linewidth=1.2)
    ax.set_xticks(x, [label for label, _ in series])
    ax.set_ylabel("Wall-clock time (s)")
    ax.set_title("(a) Controlled off-chain component time (n=30)")
    ax.grid(axis="y", alpha=0.25)

    ax = axes[1]
    gas = [zktls_testnet["onchainGasUsed"]["mean"],
           vdf_testnet["gasSummary"]["wesolowski_vdf_v2_valid_proof"]["mean"]]
    gas_millions = np.asarray(gas, dtype=float) / 1e6
    bars = ax.bar([0, 1], gas_millions, color=["#2878B5", "#D55E00"], width=0.62)
    ax.set_xticks([0, 1], ["Reclaim zkTLS\nverification", "Wesolowski VDF\nT=65,536"])
    ax.set_ylabel("Base Sepolia receipt gas (millions)")
    ax.set_title("(b) Base Sepolia verification\n(n=3 repeated receipts)", pad=8)
    ax.grid(axis="y", alpha=0.25)
    ax.set_ylim(0, max(gas_millions) * 1.14)
    for bar, value, plotted_value in zip(bars, gas, gas_millions):
        ax.text(bar.get_x() + bar.get_width() / 2, plotted_value + max(gas_millions) * 0.018,
                f"{value/1e6:.2f}M" if value >= 1e6 else f"{value/1000:.0f}k",
                ha="center", va="bottom", fontsize=10)

    fig.suptitle("Standalone cryptographic component benchmarks", fontsize=14, fontweight="bold")
    fig.subplots_adjust(left=0.07, right=0.985, top=0.82, bottom=0.18, wspace=0.28)
    for suffix in ("pdf", "png"):
        fig.savefig(output / f"supplement_zktls_vdf_components.{suffix}", dpi=300, bbox_inches="tight")
    plt.close(fig)
    print(f"Standalone zkTLS/VDF supplementary figure written to {output}")


if __name__ == "__main__":
    main()
