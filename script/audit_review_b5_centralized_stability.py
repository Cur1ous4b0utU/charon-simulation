#!/usr/bin/env python3
"""Audit and plot retained Phase-11 centralized SAC training stability."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_CONFIG = ROOT / "configs" / "review-b5-centralized-stability-v1.json"
DECISION = "B5_RETAINED_CENTRALIZED_TRAINING_NUMERICALLY_STABLE"


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def quantile_frame(frame: pd.DataFrame, value: str, prefix: str) -> pd.DataFrame:
    grouped = frame.groupby("episode")[value]
    result = pd.DataFrame({
        "episode": sorted(frame.episode.unique()),
        f"{prefix}_median": grouped.median().to_numpy(),
        f"{prefix}_p025": grouped.quantile(0.025).to_numpy(),
        f"{prefix}_p975": grouped.quantile(0.975).to_numpy(),
        f"{prefix}_seeds": grouped.count().to_numpy(),
    })
    return result


def finite_audit(frame: pd.DataFrame, columns: list[str]) -> tuple[int, dict[str, dict[str, float]]]:
    nonfinite = 0
    summaries: dict[str, dict[str, float]] = {}
    for column in columns:
        values = pd.to_numeric(frame[column], errors="coerce").to_numpy(dtype=float)
        count = int((~np.isfinite(values)).sum())
        nonfinite += count
        finite = values[np.isfinite(values)]
        summaries[column] = {
            "count": int(len(values)), "nonFinite": count,
            "minimum": float(np.min(finite)), "median": float(np.median(finite)),
            "maximum": float(np.max(finite)),
        }
    return nonfinite, summaries


def describe(values: list[float]) -> dict[str, float]:
    array = np.asarray(values, dtype=float)
    return {"minimum": float(np.min(array)), "median": float(np.median(array)),
            "maximum": float(np.max(array)), "mean": float(np.mean(array))}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", default=str(DEFAULT_CONFIG))
    parser.add_argument("--run-id")
    parser.add_argument("--run", action="store_true")
    args = parser.parse_args()
    config_path = Path(args.config).resolve()
    config = json.loads(config_path.read_text(encoding="utf-8"))
    source = ROOT / config["source"]["evidence"]
    index_path = ROOT / config["source"]["trainingIndex"]
    phase11_config = ROOT / config["source"]["config"]
    run_id = args.run_id or config["outputDefaults"]["runId"]
    output = ROOT / "evidence" / config["outputDefaults"]["folder"] / run_id
    current = ROOT / "assets" / "current"

    if config["protocolVersion"] != "review-b5-centralized-training-stability-v1":
        raise RuntimeError("Unexpected B5 protocol")
    if sha256(index_path) != config["source"]["trainingIndexSha256"]:
        raise RuntimeError("B5 training-index binding changed")
    if sha256(phase11_config) != config["source"]["configSha256"]:
        raise RuntimeError("B5 Phase-11 config binding changed")
    index = json.loads(index_path.read_text(encoding="utf-8"))
    seeds = config["runs"]["seeds"]
    if index["algorithmSeeds"] != seeds or index["completedModels"] != 20 or not index["canonical"]:
        raise RuntimeError("B5 canonical seed set changed")

    print("CHARON B5 centralized training-stability audit preflight")
    print(f"  Source:      {source}")
    print(f"  Runs:        {len(seeds)} centralized seeds ({seeds[0]}--{seeds[-1]}); existing logs only")
    print("  Metrics:     constrained utility, twin-critic TD error/loss, alpha, actor diversity")
    print("  Display:     median and cross-seed 2.5/97.5 percentiles; descriptive only")
    print(f"  Output:      {output}")
    if not args.run:
        print("Preflight passed. Add --run and a fresh --run-id.")
        return
    if output.exists():
        raise RuntimeError(f"Refusing to overwrite {output}")
    output.mkdir(parents=True)
    current.mkdir(parents=True, exist_ok=True)

    episode_parts: list[pd.DataFrame] = []
    learning_parts: list[pd.DataFrame] = []
    checkpoint_parts: list[pd.DataFrame] = []
    seed_rows: list[dict[str, object]] = []
    actor_hashes = {int(row["algorithmSeed"]): row["sha256"] for row in index["actorHashes"]}
    first_update_episodes: list[int] = []
    for seed in seeds:
        seed_dir = source / f"algorithm-seed-{seed}"
        complete = json.loads((seed_dir / "complete.json").read_text(encoding="utf-8"))
        if complete["algorithmSeed"] != seed or not complete["canonical"] or complete["nonFinite"]:
            raise RuntimeError(f"B5 invalid completion record for {seed}")
        episodes = pd.read_csv(seed_dir / "episode-summary.csv")
        learning = pd.read_csv(seed_dir / "learning-trace.csv")
        checkpoints = pd.read_csv(seed_dir / "deterministic-training-evaluation.csv")
        action = json.loads((seed_dir / "intrinsic-action-audit.json").read_text(encoding="utf-8"))
        if len(episodes) != 200 or set(episodes.algorithm_seed) != {seed} or set(learning.algorithm_seed) != {seed}:
            raise RuntimeError(f"B5 incomplete trace for {seed}")
        boundaries = episodes.train_steps.to_numpy(dtype=int)
        mapped = np.searchsorted(boundaries, learning.train_step.to_numpy(dtype=int), side="left") + 1
        if np.any(mapped > 200):
            raise RuntimeError(f"B5 train-step mapping failed for {seed}")
        learning = learning.copy()
        learning["episode"] = mapped
        first_update_episodes.append(int(mapped.min()))
        episodes = episodes.copy()
        episodes["utility_trailing10"] = episodes.constrained_utility.rolling(10, min_periods=10).mean()
        per_episode_learning = learning.groupby("episode", as_index=False).agg(
            td_error_mean=("tdErrorMean", "mean"),
            td_error_maximum=("tdErrorMaximum", "max"),
            q1_loss=("q1Loss", "mean"), q2_loss=("q2Loss", "mean"),
            actor_loss=("actorLoss", "mean"), alpha_update=("alpha", "last"),
            gradient_updates=("train_step", "count"),
        )
        episode_parts.append(episodes)
        learning_parts.append(per_episode_learning.assign(algorithm_seed=seed))
        checkpoint_parts.append(checkpoints)
        eigenvalues = np.asarray(action["actionMoments"]["eigenvalues"], dtype=float)
        seed_rows.append({
            "seed": seed, "learning_rows": len(learning), "first_update_episode": int(mapped.min()),
            "final_alpha": float(complete["finalAlpha"]),
            "selected_episode": int(complete["modelSelection"]["selectedEpisode"]),
            "selected_actor_sha256": actor_hashes[seed],
            "sampled_entropy_nats": float(action["sampledEntropyMeanNats"]),
            "minimum_action_covariance_eigenvalue": float(eigenvalues.min()),
            "maximum_action_covariance_eigenvalue": float(eigenvalues.max()),
            "projection_activation_rate": float(action["projectionActivationRate"]),
        })

    episode_all = pd.concat(episode_parts, ignore_index=True)
    learning_all = pd.concat(learning_parts, ignore_index=True)
    checkpoint_all = pd.concat(checkpoint_parts, ignore_index=True)
    seed_frame = pd.DataFrame(seed_rows)
    raw_learning = pd.concat([pd.read_csv(source / f"algorithm-seed-{seed}" / "learning-trace.csv")
                              for seed in seeds], ignore_index=True)
    raw_nonfinite, learning_metric_summaries = finite_audit(raw_learning, [
        "q1Loss", "q2Loss", "tdErrorMean", "tdErrorMaximum", "actorLoss", "alphaLoss", "alpha"
    ])
    episode_nonfinite, episode_metric_summaries = finite_audit(episode_all, [
        "constrained_utility", "mean_base_utility", "aggregate_operational_violation", "alpha"
    ])
    expected_learning = config["runs"]["expectedLearningRows"]
    expected_episodes = config["runs"]["expectedEpisodeRows"]
    if len(raw_learning) != expected_learning or len(episode_all) != expected_episodes:
        raise RuntimeError("B5 canonical row count changed")

    utility_curve = quantile_frame(episode_all.dropna(subset=["utility_trailing10"]),
                                   "utility_trailing10", "utility")
    td_curve = quantile_frame(learning_all, "td_error_mean", "td_error")
    alpha_curve = quantile_frame(episode_all, "alpha", "alpha")
    curves = utility_curve.merge(alpha_curve, on="episode", how="outer").merge(td_curve, on="episode", how="outer")
    curves = curves.sort_values("episode")

    early_low, early_high = config["analysis"]["earlyTrainedWindowEpisodes"]
    late_low, late_high = config["analysis"]["lateWindowEpisodes"]
    per_seed_windows = []
    for seed in seeds:
        learn_seed = learning_all[learning_all.algorithm_seed == seed]
        ep_seed = episode_all[episode_all.algorithm_seed == seed]
        early = learn_seed[learn_seed.episode.between(early_low, early_high)]
        late = learn_seed[learn_seed.episode.between(late_low, late_high)]
        per_seed_windows.append({
            "seed": seed,
            "early_mean_td_error": float(early.td_error_mean.mean()),
            "late_mean_td_error": float(late.td_error_mean.mean()),
            "late_to_early_td_ratio": float(late.td_error_mean.mean() / early.td_error_mean.mean()),
            "early_mean_q_loss": float(pd.concat([early.q1_loss, early.q2_loss]).mean()),
            "late_mean_q_loss": float(pd.concat([late.q1_loss, late.q2_loss]).mean()),
            "early_mean_utility": float(ep_seed[ep_seed.episode.between(early_low, early_high)].constrained_utility.mean()),
            "late_mean_utility": float(ep_seed[ep_seed.episode.between(late_low, late_high)].constrained_utility.mean()),
        })
    windows = pd.DataFrame(per_seed_windows)
    minimum_alpha = config["trainingSemantics"]["minimumAlpha"]
    maximum_alpha = config["trainingSemantics"]["maximumAlpha"]
    tolerance = config["analysis"]["alphaBoundaryTolerance"]
    alpha_values = episode_all.alpha.to_numpy(dtype=float)
    alpha_boundary_hits = int(((np.abs(alpha_values - minimum_alpha) <= tolerance)
                               | (np.abs(alpha_values - maximum_alpha) <= tolerance)).sum())
    unique_hashes = int(seed_frame.selected_actor_sha256.nunique())
    minimum_covariance_eigenvalue = float(seed_frame.minimum_action_covariance_eigenvalue.min())
    all_finite = raw_nonfinite + episode_nonfinite == 0
    stable = (all_finite and alpha_boundary_hits == 0 and unique_hashes == 20
              and minimum_covariance_eigenvalue > 0)
    decision = DECISION if stable else "B5_CENTRALIZED_TRAINING_STABILITY_FLAGGED"
    summary = {
        "schemaVersion": 1, "protocolVersion": config["protocolVersion"], "runId": run_id,
        "decision": decision,
        "provenance": {"seeds": seeds, "episodeRows": len(episode_all),
                       "learningRows": len(raw_learning), "firstUpdateEpisodes": sorted(set(first_update_episodes)),
                       "retrainingPerformed": False},
        "finiteAudit": {"allFinite": all_finite, "nonFiniteCount": raw_nonfinite + episode_nonfinite,
                        "learningMetrics": learning_metric_summaries,
                        "episodeMetrics": episode_metric_summaries},
        "criticDynamics": {
            "earlyEpisodes": [early_low, early_high], "lateEpisodes": [late_low, late_high],
            "earlyMeanTdErrorAcrossSeeds": describe(windows.early_mean_td_error.tolist()),
            "lateMeanTdErrorAcrossSeeds": describe(windows.late_mean_td_error.tolist()),
            "lateToEarlyTdRatioAcrossSeeds": describe(windows.late_to_early_td_ratio.tolist()),
            "earlyMeanQLossAcrossSeeds": describe(windows.early_mean_q_loss.tolist()),
            "lateMeanQLossAcrossSeeds": describe(windows.late_mean_q_loss.tolist()),
        },
        "temperature": {
            "configuredBounds": [minimum_alpha, maximum_alpha], "initialAlpha": config["trainingSemantics"]["initialAlpha"],
            "observed": describe(alpha_values.tolist()), "finalAcrossSeeds": describe(seed_frame.final_alpha.tolist()),
            "boundaryHits": alpha_boundary_hits, "boundaryHitRate": alpha_boundary_hits / len(alpha_values),
        },
        "actorDiversity": {
            "uniqueSelectedActorHashes": unique_hashes, "expectedActors": 20,
            "minimumActionCovarianceEigenvalueAcrossSeeds": minimum_covariance_eigenvalue,
            "sampledEntropyAcrossSeeds": describe(seed_frame.sampled_entropy_nats.tolist()),
            "selectedEpisodes": seed_frame.selected_episode.value_counts().sort_index().to_dict(),
        },
        "utilityDynamics": {
            "earlyMeanAcrossSeeds": describe(windows.early_mean_utility.tolist()),
            "lateMeanAcrossSeeds": describe(windows.late_mean_utility.tolist()),
        },
        "claimBoundary": config["claimBoundary"],
    }

    curves.to_csv(output / "stability-curves.csv", index=False)
    seed_frame.merge(windows, on="seed").to_csv(output / "per-seed-stability.csv", index=False)
    checkpoint_all.to_csv(output / "checkpoint-utility.csv", index=False)
    (output / "summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    (output / "gate.json").write_text(json.dumps({
        "schemaVersion": 1, "protocolVersion": config["protocolVersion"], "runId": run_id,
        "decision": decision, "allFinite": all_finite, "alphaBoundaryHits": alpha_boundary_hits,
        "uniqueSelectedActorHashes": unique_hashes,
        "minimumActionCovarianceEigenvalueAcrossSeeds": minimum_covariance_eigenvalue,
        "criticLateToEarlyTdRatio": summary["criticDynamics"]["lateToEarlyTdRatioAcrossSeeds"],
        "retrainingPerformed": False, "claimBoundary": config["claimBoundary"]
    }, indent=2), encoding="utf-8")

    plt.rcParams.update({
        "font.family": "DejaVu Serif", "font.size": 8, "axes.titlesize": 8,
        "axes.labelsize": 8, "legend.fontsize": 7, "xtick.labelsize": 7,
        "ytick.labelsize": 7, "pdf.fonttype": 42, "ps.fonttype": 42,
    })
    fig, axes = plt.subplots(1, 3, figsize=(7.16, 2.45), constrained_layout=True)
    update_episode = min(first_update_episodes)

    ax = axes[0]
    u = curves.dropna(subset=["utility_median"])
    ax.fill_between(u.episode, u.utility_p025, u.utility_p975, color="#56b4e9", alpha=0.22, linewidth=0)
    ax.plot(u.episode, u.utility_median, color="#0072b2", lw=1.3)
    ax.axvline(update_episode, color="#777777", lw=0.8, ls="--")
    ax.set_title("(a)", fontsize=8, fontweight="bold", pad=4)
    ax.set_xlabel("Training episode")
    ax.set_ylabel("Trailing 10-episode mean")
    ax.grid(True, alpha=0.2)

    ax = axes[1]
    t = curves.dropna(subset=["td_error_median"])
    ax.fill_between(t.episode, t.td_error_p025, t.td_error_p975, color="#e69f00", alpha=0.22, linewidth=0)
    ax.plot(t.episode, t.td_error_median, color="#d55e00", lw=1.3)
    ax.axvline(update_episode, color="#777777", lw=0.8, ls="--")
    ax.set_yscale("log")
    ax.set_title("(b)", fontsize=8, fontweight="bold", pad=4)
    ax.set_xlabel("Training episode")
    ax.set_ylabel("Mean absolute TD error")
    ax.grid(True, alpha=0.2)

    ax = axes[2]
    a = curves.dropna(subset=["alpha_median"])
    ax.fill_between(a.episode, a.alpha_p025, a.alpha_p975, color="#009e73", alpha=0.22, linewidth=0)
    ax.plot(a.episode, a.alpha_median, color="#009e73", lw=1.3)
    ax.axhline(config["trainingSemantics"]["initialAlpha"], color="#777777", lw=0.8, ls=":")
    ax.axvline(update_episode, color="#777777", lw=0.8, ls="--")
    ax.set_title("(c)", fontsize=8, fontweight="bold", pad=4)
    ax.set_xlabel("Training episode")
    ax.set_ylabel(r"Temperature $\alpha$")
    ax.grid(True, alpha=0.2)

    for directory in (output, current):
        fig.savefig(directory / "q1_centralized_training_stability.png", dpi=300, bbox_inches="tight")
        fig.savefig(directory / "q1_centralized_training_stability.pdf", bbox_inches="tight")
    curves.to_csv(current / "q1_centralized_training_stability.csv", index=False)
    plt.close(fig)
    readme = (
        "# Centralized training stability figure\n\n"
        "Panels show the median across 20 retained centralized seeds; shaded bands are descriptive "
        "cross-seed 2.5th--97.5th percentile envelopes. Utility is a trailing 10-episode mean. "
        "TD error is the per-episode mean absolute error pooled over both critics and displayed on a log scale. "
        "The dashed vertical line marks the first episode containing SAC updates after replay warm-up. "
        "No retraining was performed.\n"
    )
    (current / "q1_centralized_training_stability.README.md").write_text(readme, encoding="utf-8")
    print(f"B5 centralized stability evidence written to {output}")
    print(f"  rows: episodes={len(episode_all)} learning={len(raw_learning)} nonfinite={raw_nonfinite + episode_nonfinite}")
    print(f"  TD late/early ratio median={summary['criticDynamics']['lateToEarlyTdRatioAcrossSeeds']['median']:.6f}")
    print(f"  alpha observed=[{summary['temperature']['observed']['minimum']:.6f}, {summary['temperature']['observed']['maximum']:.6f}]; boundary hits={alpha_boundary_hits}")
    print(f"  actor hashes={unique_hashes}/20; min action covariance eigenvalue={minimum_covariance_eigenvalue:.6f}")
    print(f"  Decision: {decision}")


if __name__ == "__main__":
    main()
