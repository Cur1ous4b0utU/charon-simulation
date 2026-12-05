"""Render the final intrinsic-four federation dynamics with Miniconda Matplotlib."""
from __future__ import annotations

import csv
import shutil
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets" / "current"
PUBLIC = ROOT / "assets"
TRAIN = ROOT / "evidence" / "review-phase11-charon-federated-training" / "intrinsic-four-final-charon-training-20seed-01"


def rows(seed: int) -> list[dict[str, str]]:
    with (TRAIN / f"algorithm-seed-{seed}" / "federation-rounds.csv").open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def band(values: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    mean = values.mean(axis=0)
    sem = values.std(axis=0, ddof=1) / np.sqrt(values.shape[0])
    return mean, mean - 1.96 * sem, mean + 1.96 * sem


def main() -> None:
    utility, divergence, updates = [], [], []
    for seed in range(7031, 7051):
        data = rows(seed)
        utility.append([float(row["mean_worker_utility"]) for row in data])
        divergence.append([float(row["mean_worker_model_rms_divergence"]) for row in data])
        updates.append([float(row["mean_cumulative_sac_updates"]) for row in data])
    utility, divergence, updates = map(np.asarray, (utility, divergence, updates))
    rounds = np.arange(1, 21)
    plt.rcParams.update({
        "font.family": "serif", "font.serif": ["Times New Roman", "Times", "DejaVu Serif"],
        "font.size": 8, "axes.titlesize": 8, "axes.labelsize": 8,
        "xtick.labelsize": 7, "ytick.labelsize": 7, "legend.fontsize": 7,
        "axes.spines.top": False, "axes.spines.right": False, "pdf.fonttype": 42,
    })
    fig, axes = plt.subplots(1, 3, figsize=(7.15, 2.35), constrained_layout=True)
    specs = [
        (utility, "#2878B5", "(a)", "Constrained utility"),
        (divergence, "#D97706", "(b)", "Model RMS divergence"),
        (updates, "#2A9D74", "(c)", "Cumulative updates"),
    ]
    for axis, (values, color, title, ylabel) in zip(axes, specs):
        mean, low, high = band(values)
        axis.plot(rounds, mean, color=color, linewidth=2.3)
        axis.fill_between(rounds, low, high, color=color, alpha=.19, linewidth=0)
        axis.set_title(title, fontweight="bold")
        axis.set_xlabel("Federation round")
        axis.set_ylabel(ylabel)
        axis.set_xticks([1, 5, 10, 15, 20])
        axis.grid(axis="y", alpha=.25)
    OUT.mkdir(parents=True, exist_ok=True)
    for suffix in ("png", "pdf"):
        target = OUT / f"scenario5_intrinsic_four_federated_training.{suffix}"
        fig.savefig(target, dpi=300 if suffix == "png" else None, bbox_inches="tight")
        shutil.copyfile(target, PUBLIC / target.name)
    plt.close(fig)
    print("Intrinsic-four federation figure written to assets/current and assets/")


if __name__ == "__main__":
    main()
