"""Seed-level publication summaries with bootstrap confidence intervals.

Raw rows are never smoothed. Inference uses one summary value per independent seed,
avoiding pseudo-replication from treating steps within a run as independent runs.
"""
from pathlib import Path
import json
import re
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
METRICS = ROOT / "metrics"
OUT_CSV = METRICS / "publication_multiseed_summary.csv"
OUT_JSON = METRICS / "publication_multiseed_summary.json"
BOOTSTRAP_SEED = 20260717
PLAN = json.loads((ROOT / "configs" / "analysis-plan.json").read_text(encoding="utf-8"))

def canonical_files(pattern, seeds, expected_rows):
    files = []
    for seed in seeds:
        path = METRICS / pattern.format(seed=seed)
        if not path.exists():
            raise FileNotFoundError(f"Missing canonical input: {path}")
        rows = pd.read_csv(path)
        if len(rows) != expected_rows:
            raise ValueError(f"Expected {expected_rows} rows in {path}, found {len(rows)}")
        files.append((str(seed), path, rows))
    return files

def seed_from_path(path: Path) -> str:
    match = re.search(r"_seed([^.]*)\.csv$", path.name)
    return match.group(1) if match else path.stem

def bootstrap_ci(values, confidence=0.95, repetitions=10000):
    x = np.asarray(values, dtype=float)
    x = x[np.isfinite(x)]
    if len(x) < 2:
        return (float(x[0]), float(x[0])) if len(x) else (np.nan, np.nan)
    rng = np.random.default_rng(BOOTSTRAP_SEED)
    means = rng.choice(x, size=(repetitions, len(x)), replace=True).mean(axis=1)
    alpha = (1 - confidence) / 2
    return tuple(np.quantile(means, [alpha, 1 - alpha]))

def add_summary(rows, scenario, metric, seed_values):
    values = [float(v) for v in seed_values if np.isfinite(v)]
    if not values: return
    low, high = bootstrap_ci(values)
    rows.append({
        "scenario": scenario, "metric": metric, "n_seeds": len(values),
        "mean": np.mean(values), "median": np.median(values), "sd": np.std(values, ddof=1) if len(values) > 1 else 0,
        "iqr": np.quantile(values, .75) - np.quantile(values, .25),
        "ci95_low": low, "ci95_high": high,
    })

def scenario1(rows):
    cfg = PLAN["scenario1"]
    for policy in cfg["policies"]:
        files = canonical_files(
            f"scenario1_{policy}_routing_seed{{seed}}.csv",
            cfg["seeds"], cfg["transactionsPerSeed"]
        )
        metrics = {"median_e2e_ms": [], "p95_e2e_ms": [], "success_rate": [], "mean_queue_wait_ms": []}
        for _, _, df in files:
            expected_provenance = "SYNTHETIC_PROTOCOL_ABSTRACTION" if policy in cfg["abstractionPolicies"] else cfg["provenance"]
            if set(df["provenance"].astype(str)) != {expected_provenance}:
                raise ValueError(f"Unexpected Scenario 1 provenance for {policy}")
            metrics["median_e2e_ms"].append(df["e2e_latency_ms"].median())
            metrics["p95_e2e_ms"].append(df["e2e_latency_ms"].quantile(.95))
            metrics["success_rate"].append(df["success"].mean())
            metrics["mean_queue_wait_ms"].append(df["queue_wait_ms"].mean())
        for metric, values in metrics.items():
            add_summary(rows, f"scenario1_{policy}", metric, values)

def scenario5(rows):
    cfg = PLAN["scenario5"]
    dqn_by_seed, maut_by_seed, frl_by_seed, tensor_by_seed = {}, {}, {}, {}
    expected_dqn = cfg["stepsPerSeed"] * len(cfg["configs"])
    expected_maut = cfg["aggregationRoundsPerSeed"] * len(cfg["attacks"]) * len(cfg["strategies"])
    evaluations = int(np.ceil(cfg["aggregationRoundsPerSeed"] / cfg["robustEvaluationEveryRounds"]))
    expected_tensor = evaluations * len(cfg["attacks"]) * len(cfg["strategies"])
    for seed in cfg["seeds"]:
        paths = {
            "dqn": METRICS / f"scenario5_dqn_sensitivity_seed{seed}.csv",
            "maut": METRICS / f"scenario5_aggregation_robustness_seed{seed}.csv",
            "frl": METRICS / f"scenario5_frl_convergence_seed{seed}.csv",
            "tensor": METRICS / f"scenario5_tensor_robustness_seed{seed}.csv",
        }
        for path in paths.values():
            if not path.exists(): raise FileNotFoundError(f"Missing canonical input: {path}")
        dqn, maut, frl, tensor = (pd.read_csv(paths[name]) for name in ("dqn", "maut", "frl", "tensor"))
        actual = (len(dqn), len(maut), len(frl), len(tensor))
        expected = (expected_dqn, expected_maut, cfg["aggregationRoundsPerSeed"], expected_tensor)
        if actual != expected: raise ValueError(f"Unexpected Scenario 5 row counts for seed {seed}: {actual}, expected {expected}")
        dqn_by_seed[seed], maut_by_seed[seed], frl_by_seed[seed], tensor_by_seed[seed] = dqn, maut, frl, tensor

    tail_steps = max(1, cfg["stepsPerSeed"] // 5)
    dqn_seed_metrics = {}
    for config in cfg["configs"]:
        initial_reward, final_reward, reward_delta, p95_latency = [], [], [], []
        dqn_seed_metrics[config] = {}
        for seed in cfg["seeds"]:
            frame = dqn_by_seed[seed]
            selected = frame[frame["config"] == config]
            first = selected.head(tail_steps)
            last = selected.tail(tail_steps)
            first_reward = first["reward"].mean()
            last_reward = last["reward"].mean()
            last_p95 = last["e2e_latency_ms"].quantile(.95)
            dqn_seed_metrics[config][seed] = {
                "initial_reward": first_reward,
                "final_reward": last_reward,
                "reward_delta": last_reward - first_reward,
                "final_p95_latency": last_p95,
            }
            initial_reward.append(first_reward)
            final_reward.append(last_reward)
            reward_delta.append(last_reward - first_reward)
            p95_latency.append(last_p95)
        add_summary(rows, f"scenario5_dqn_{config}", "initial_window_mean_reward", initial_reward)
        add_summary(rows, f"scenario5_dqn_{config}", "final_window_mean_reward", final_reward)
        add_summary(rows, f"scenario5_dqn_{config}", "initial_to_final_reward_delta", reward_delta)
        add_summary(rows, f"scenario5_dqn_{config}", "final_window_p95_latency_ms", p95_latency)

    reference = dqn_seed_metrics["reference"]
    for config in cfg["configs"]:
        if config == "reference": continue
        reward_difference = [
            dqn_seed_metrics[config][seed]["final_reward"] - reference[seed]["final_reward"]
            for seed in cfg["seeds"]
        ]
        latency_difference = [
            dqn_seed_metrics[config][seed]["final_p95_latency"] - reference[seed]["final_p95_latency"]
            for seed in cfg["seeds"]
        ]
        add_summary(rows, f"scenario5_dqn_{config}_vs_reference", "paired_final_reward_difference", reward_difference)
        add_summary(rows, f"scenario5_dqn_{config}_vs_reference", "paired_final_p95_latency_difference_ms", latency_difference)

    window_rounds = max(1, cfg["aggregationRoundsPerSeed"] // 10)
    frl_metrics = {
        "initial_window_mean_reward": [], "final_window_mean_reward": [], "initial_to_final_reward_delta": [],
        "initial_window_model_update_nrmse": [], "final_window_model_update_nrmse": [], "model_update_ratio_final_to_initial": [],
        "initial_window_worker_divergence": [], "final_window_worker_divergence": [],
        "final_window_mean_p95_latency_ms": [],
    }
    phase_metrics = {
        phase: {"mean_reward": [], "mean_p95_latency_ms": [], "mean_model_update_nrmse": [], "mean_worker_divergence": []}
        for phase in ("normal", "burst", "recovery")
    }
    for seed in cfg["seeds"]:
        frame = frl_by_seed[seed].sort_values("round")
        first, last = frame.head(window_rounds), frame.tail(window_rounds)
        initial_reward = first["mean_reward"].mean()
        final_reward = last["mean_reward"].mean()
        initial_update = first["model_update_nrmse"].mean()
        final_update = last["model_update_nrmse"].mean()
        frl_metrics["initial_window_mean_reward"].append(initial_reward)
        frl_metrics["final_window_mean_reward"].append(final_reward)
        frl_metrics["initial_to_final_reward_delta"].append(final_reward - initial_reward)
        frl_metrics["initial_window_model_update_nrmse"].append(initial_update)
        frl_metrics["final_window_model_update_nrmse"].append(final_update)
        frl_metrics["model_update_ratio_final_to_initial"].append(final_update / initial_update)
        frl_metrics["initial_window_worker_divergence"].append(first["worker_model_divergence_mean"].mean())
        frl_metrics["final_window_worker_divergence"].append(last["worker_model_divergence_mean"].mean())
        frl_metrics["final_window_mean_p95_latency_ms"].append(last["p95_latency_ms"].mean())
        for phase, phase_values in phase_metrics.items():
            selected = frame[frame["phase"] == phase]
            if selected.empty: raise ValueError(f"Missing Scenario 5 phase {phase} for seed {seed}")
            phase_values["mean_reward"].append(selected["mean_reward"].mean())
            phase_values["mean_p95_latency_ms"].append(selected["p95_latency_ms"].mean())
            phase_values["mean_model_update_nrmse"].append(selected["model_update_nrmse"].mean())
            phase_values["mean_worker_divergence"].append(selected["worker_model_divergence_mean"].mean())
    for metric, values in frl_metrics.items(): add_summary(rows, "scenario5_frl_stability", metric, values)
    for phase, metrics in phase_metrics.items():
        for metric, values in metrics.items(): add_summary(rows, f"scenario5_frl_phase_{phase}", metric, values)

    for attack in cfg["attacks"]:
        for strategy in cfg["strategies"]:
            maut_error, maut_success = [], []
            tensor_nrmse, tensor_diversion, tensor_regret, tensor_success = [], [], [], []
            for seed in cfg["seeds"]:
                maut = maut_by_seed[seed]
                scalar = maut[(maut["attack"] == attack) & (maut["strategy"] == strategy)]
                maut_error.append(scalar["l2_error"].mean())
                maut_success.append(scalar["attack_success"].mean())
                tensor = tensor_by_seed[seed]
                neural = tensor[(tensor["attack"] == attack) & (tensor["strategy"] == strategy)]
                tensor_nrmse.append(neural["parameter_nrmse"].mean())
                tensor_diversion.append(neural["policy_action_diversion"].mean())
                tensor_regret.append(neural["mean_clean_policy_regret"].mean())
                tensor_success.append(neural["attack_success"].mean())
            suffix = f"{attack}_{strategy}"
            add_summary(rows, f"scenario5_maut_{suffix}", "mean_l2_error", maut_error)
            add_summary(rows, f"scenario5_maut_{suffix}", "attack_success_rate", maut_success)
            add_summary(rows, f"scenario5_tensor_{suffix}", "mean_parameter_nrmse", tensor_nrmse)
            add_summary(rows, f"scenario5_tensor_{suffix}", "mean_policy_action_diversion", tensor_diversion)
            add_summary(rows, f"scenario5_tensor_{suffix}", "mean_clean_policy_regret", tensor_regret)
            add_summary(rows, f"scenario5_tensor_{suffix}", "attack_success_rate", tensor_success)

def scenario4(rows):
    cfg = PLAN["scenario4"]
    files = canonical_files("scenario4_single_loop_routing_v2_seed{seed}.csv", cfg["seeds"], cfg["cyclesPerSeed"])
    metrics = {"median_e2e_ms": [], "p95_e2e_ms": [], "max_queue_depth": [], "mean_aggregation_wait_ms": []}
    for _, path, df in files:
        metrics["median_e2e_ms"].append(df["e2e_latency_ms"].median())
        metrics["p95_e2e_ms"].append(df["e2e_latency_ms"].quantile(.95))
        metrics["max_queue_depth"].append(df["queue_depth"].max())
        metrics["mean_aggregation_wait_ms"].append(df["aggregation_wait_ms"].mean())
    for metric, values in metrics.items(): add_summary(rows, "scenario4_single_loop", metric, values)

def scenario6(rows, mode):
    cfg = PLAN["scenario6"]
    weight_files = canonical_files(f"scenario6_{mode}_weights_seed{{seed}}.csv", cfg["seeds"], cfg["stepsPerSeed"])
    route_files = {seed: df for seed, _, df in canonical_files(f"scenario6_{mode}_routing_seed{{seed}}.csv", cfg["seeds"], cfg["stepsPerSeed"])}
    final_imbalance, first_crossing, sustained_recovery, recovery_success, median_latency = [], [], [], [], []
    for seed, path, df in weight_files:
        final_imbalance.append(df["imbalance_score"].iloc[-1])
        reached = np.flatnonzero(df["imbalance_score"].to_numpy() <= 5.0)
        first_crossing.append(float(reached[0] + 1) if len(reached) else float(len(df) + 1))
        stable = np.flatnonzero(df["recovery_state"].astype(str).to_numpy() == "STABILIZED")
        sustained_recovery.append(float(stable[0] + 1) if len(stable) else float(len(df) + 1))
        recovery_success.append(1.0 if len(stable) else 0.0)
        if seed in route_files:
            routing = route_files[seed]
            median_latency.append(routing["e2e_latency_ms"].median())
    add_summary(rows, f"scenario6_{mode}", "final_imbalance", final_imbalance)
    add_summary(rows, f"scenario6_{mode}", "first_step_to_imbalance_le_5", first_crossing)
    add_summary(rows, f"scenario6_{mode}", "sustained_recovery_step", sustained_recovery)
    add_summary(rows, f"scenario6_{mode}", "sustained_recovery_rate", recovery_success)
    add_summary(rows, f"scenario6_{mode}", "median_e2e_ms", median_latency)

def main():
    rows = []
    scenario1(rows)
    scenario4(rows)
    scenario5(rows)
    scenario6(rows, "local")
    scenario6(rows, "swarm")
    if not rows:
        raise SystemExit("No revised multi-seed CSV files found")
    result = pd.DataFrame(rows)
    result.to_csv(OUT_CSV, index=False)
    OUT_JSON.write_text(json.dumps({"bootstrapSeed": BOOTSTRAP_SEED, "summaries": rows}, indent=2), encoding="utf-8")
    print(result.to_string(index=False))
    print(f"\nWrote {OUT_CSV}\nWrote {OUT_JSON}")

if __name__ == "__main__":
    main()
