"""Generate manuscript-specific vector figures from canonical Charon evidence."""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch
import numpy as np


COLORS = {
    "blue": "#2455A4",
    "cyan": "#DCEFFA",
    "green": "#2E8B57",
    "green_fill": "#DFF3E8",
    "orange": "#C96A24",
    "orange_fill": "#FBE8D8",
    "gray": "#59636E",
    "gray_fill": "#EEF1F4",
    "red": "#B6403B",
}


def box(ax, xy, width, height, title, body, face, edge, fontsize=9):
    patch = FancyBboxPatch(
        xy, width, height, boxstyle="round,pad=0.018,rounding_size=0.025",
        facecolor=face, edgecolor=edge, linewidth=1.4,
    )
    ax.add_patch(patch)
    x, y = xy
    ax.text(x + width / 2, y + height * 0.70, title, ha="center", va="center",
            fontsize=fontsize + 1, fontweight="bold", color="#17202A")
    ax.text(x + width / 2, y + height * 0.32, body, ha="center", va="center",
            fontsize=fontsize, color="#273746", linespacing=1.25)
    return patch


def arrow(ax, start, end, color="#566573", style="-|>", connection="arc3"):
    ax.add_patch(FancyArrowPatch(start, end, arrowstyle=style,
                                mutation_scale=13, linewidth=1.35,
                                color=color, connectionstyle=connection))


def architecture(output: Path):
    fig, ax = plt.subplots(figsize=(15.5, 8.2))
    ax.set_xlim(0, 1); ax.set_ylim(0, 1); ax.axis("off")

    ax.text(0.02, 0.965, "Underlying interoperability substrate", fontsize=13,
            fontweight="bold", color=COLORS["gray"])
    box(ax, (0.03, 0.77), .17, .13, "Source chain / application",
        "submission, ordering,\nsource finality", COLORS["gray_fill"], COLORS["gray"])
    box(ax, (0.40, 0.77), .20, .13, "Candidate relay providers",
        "message transport and\nservice-specific execution", COLORS["gray_fill"], COLORS["gray"])
    box(ax, (0.80, 0.77), .17, .13, "Destination chain",
        "validity, execution,\ndestination finality", COLORS["gray_fill"], COLORS["gray"])
    arrow(ax, (.20, .835), (.40, .835)); arrow(ax, (.60, .835), (.80, .835))

    ax.text(0.02, 0.695, "Charon control layer", fontsize=13,
            fontweight="bold", color=COLORS["blue"])
    box(ax, (0.03, 0.48), .17, .15, "Challenge + telemetry",
        "relay, epoch, nonce,\nmetrics, sample commitment", COLORS["cyan"], COLORS["blue"])
    box(ax, (0.255, 0.48), .18, .15, "Authenticated provenance",
        "Reclaim zkFetch\nsigned HTTPS claim", COLORS["cyan"], COLORS["blue"])
    box(ax, (0.475, 0.48), .17, .15, "Sequential work",
        "RSA-2048 Wesolowski\nT = 65,536", COLORS["cyan"], COLORS["blue"])
    box(ax, (0.685, 0.48), .15, .15, "Private metrics",
        "Groth16 means over\n8 private samples", COLORS["cyan"], COLORS["blue"])
    box(ax, (0.875, 0.48), .10, .15, "Atomic registry",
        "accept all\nor reject", COLORS["green_fill"], COLORS["green"], fontsize=8)
    arrow(ax, (.20, .555), (.255, .555)); arrow(ax, (.435, .555), (.475, .555))
    arrow(ax, (.645, .555), (.685, .555)); arrow(ax, (.835, .555), (.875, .555))
    ax.text(.55, .445, "Common statement binding; separate proof systems, not a combined SNARK",
            ha="center", fontsize=9.5, color=COLORS["blue"], fontweight="bold")

    box(ax, (0.03, 0.12), .18, .18, "30 Non-IID DQN workers",
        "5-D aggregate state\n5 weight-boost actions\n4,869 parameters", COLORS["orange_fill"], COLORS["orange"])
    box(ax, (0.29, 0.12), .18, .18, "Robust federation",
        "coordinate median\nfull tensor + MAUT\nPolyak local blending", COLORS["orange_fill"], COLORS["orange"])
    box(ax, (0.55, 0.12), .18, .18, "Committed proposal",
        "worker root, global root,\nDA digest, proof domain", COLORS["orange_fill"], COLORS["orange"])
    box(ax, (0.81, 0.12), .17, .18, "Optimistic challenge",
        "one DQN coordinate +\nall five MAUT coordinates", COLORS["orange_fill"], COLORS["orange"])
    arrow(ax, (.21, .21), (.29, .21)); arrow(ax, (.47, .21), (.55, .21)); arrow(ax, (.73, .21), (.81, .21))
    arrow(ax, (.38, .31), (.91, .47), color=COLORS["orange"], connection="arc3,rad=-0.15")
    arrow(ax, (.925, .635), (.925, .77), color=COLORS["green"])
    ax.text(.02, .035,
            "Boundary: Charon selects and updates relay policy. The substrate remains responsible for cross-chain validity, finality, execution, liquidity, and rollback.",
            fontsize=9.2, color=COLORS["gray"], fontweight="bold")
    fig.tight_layout()
    fig.savefig(output / "charon_scope_reset_architecture.pdf", bbox_inches="tight")
    fig.savefig(output / "charon_scope_reset_architecture.png", dpi=300, bbox_inches="tight")
    plt.close(fig)


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def crypto_profile(root: Path, output: Path):
    robust = read_json(root / "evidence/scenario3/scenario3-robust-aggregation-canonical-01/summary.json")
    vdf = read_json(root / "evidence/scenario3/scenario3-vdfv2-optimized-canonical-01/vdf_publication_summary.json")
    zktls = read_json(root / "evidence/zktls/reclaim-zktls-canonical-02/summary.json")
    integrated = read_json(root / "evidence/scenario3/scenario3-integrated-fast-loop-canonical-01/summary.json")

    labels = ["Robust aggregation\nGroth16", "Wesolowski\nVDF", "Reclaim\nzkFetch", "Integrated\nFast Loop"]
    time_ms = [robust["provingMs"]["mean"],
               vdf["evaluationTimeMs"]["mean"] + vdf["proofGenerationTimeMs"]["mean"],
               zktls["generationMs"]["mean"],
               integrated["reclaimGenerationMs"]["mean"] + integrated["metricsProvingMs"]["mean"] +
               integrated["vdfEvaluationMs"]["mean"] + integrated["vdfProofGenerationMs"]["mean"]]
    gas = [robust["localEvmGas"]["mean"], vdf["localReceiptGas"]["mean"],
           zktls["onchainEstimatedGas"]["mean"], integrated["totalOnchainGasUsed"]["mean"]]
    provenance = ["30 proofs", "30 proofs", "30 proofs", "3 testnet epochs"]

    fig, axes = plt.subplots(1, 2, figsize=(12, 4.8))
    colors = [COLORS["blue"], COLORS["orange"], COLORS["green"], COLORS["red"]]
    x = np.arange(len(labels))
    axes[0].bar(x, time_ms, color=colors)
    axes[0].set_yscale("log"); axes[0].set_ylabel("End-to-end component time (ms, log scale)")
    axes[1].bar(x, gas, color=colors)
    axes[1].set_yscale("log"); axes[1].set_ylabel("Verification / epoch gas (log scale)")
    for ax, vals in zip(axes, [time_ms, gas]):
        ax.set_xticks(x, labels); ax.grid(axis="y", alpha=.25)
        for i, (value, note) in enumerate(zip(vals, provenance)):
            ax.text(i, value * 1.13, f"{value:,.0f}\n{note}", ha="center", va="bottom", fontsize=8)
    axes[0].set_title("Off-chain proof-package production")
    axes[1].set_title("On-chain verification scope")
    fig.suptitle("Canonical cryptographic feasibility measurements", fontsize=14)
    fig.tight_layout()
    fig.savefig(output / "scenario3_crypto_profile.pdf", bbox_inches="tight")
    fig.savefig(output / "scenario3_crypto_profile.png", dpi=300, bbox_inches="tight")
    plt.close(fig)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--root", default=Path(__file__).resolve().parents[1])
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    root = Path(args.root).resolve(); output = Path(args.output).resolve()
    output.mkdir(parents=True, exist_ok=True)
    architecture(output)
    crypto_profile(root, output)
    print(f"Q1 manuscript assets written to {output}")


if __name__ == "__main__":
    main()
