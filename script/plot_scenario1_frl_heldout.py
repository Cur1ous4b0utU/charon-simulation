"""Plots for the crossed frozen-FRL-model x held-out-workload design."""

from pathlib import Path
import argparse
import json
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt

LABELS = {
    "charon_frl_frozen": "Charon (frozen FRL global)", "acheron_static": "Acheron",
    "random": "Random", "oracle": "Oracle", "layerzero_static": "LayerZero static (sim.)",
    "layerzero_reconfigured": "LayerZero reconfigured (sim.)", "zkbridge": "zkBridge fixed path (sim.)",
    "contextual_bandit": "Contextual bandit",
}

# Main-paper comparison requested by the authors. Additional diagnostic baselines
# remain in the raw summaries and crossed analysis, but are not drawn here.
PUBLICATION_POLICIES = [
    "charon_frl_frozen",
    "acheron_static",
    "layerzero_reconfigured",
    "zkbridge",
]

def save(fig, output, name):
    fig.tight_layout(); fig.savefig(output / f"{name}.pdf", bbox_inches="tight")
    fig.savefig(output / f"{name}.png", dpi=300, bbox_inches="tight"); plt.close(fig)

def crossed_ci(frame, metric, rng, samples=10000):
    pivot = frame.pivot(index="training_model_seed", columns="evaluation_seed", values=metric).to_numpy()
    draws = np.empty(samples)
    for i in range(samples):
        model_idx = rng.integers(0, pivot.shape[0], pivot.shape[0])
        eval_idx = rng.integers(0, pivot.shape[1], pivot.shape[1])
        draws[i] = pivot[np.ix_(model_idx, eval_idx)].mean()
    return pivot.mean(), np.quantile(draws, [0.025, 0.975])

def one_axis_ci(values, rng, samples=10000):
    values = np.asarray(values, dtype=float)
    draws = rng.choice(values, (samples, len(values)), replace=True).mean(axis=1)
    return values.mean(), np.quantile(draws, [0.025, 0.975])

def main():
    parser = argparse.ArgumentParser(); parser.add_argument("--input-dir", required=True)
    parser.add_argument("--output-dir"); parser.add_argument("--seed", type=int, default=20260722)
    args = parser.parse_args(); source = Path(args.input_dir).resolve()
    output = Path(args.output_dir).resolve() if args.output_dir else source / "plots"
    cells_file = source / "scenario1_frl_heldout_cell_summary.csv"
    analysis_file = source / "scenario1_frl_heldout_analysis.json"
    if not cells_file.exists() or not analysis_file.exists(): raise SystemExit("Run FRL held-out evaluation and crossed analysis first")
    output.mkdir(parents=True, exist_ok=True); cells = pd.read_csv(cells_file)
    analysis = json.loads(analysis_file.read_text(encoding="utf-8")); rng = np.random.default_rng(args.seed)
    loads = sorted(cells.offered_load_tps.unique()); selected = loads[0]
    at_load = cells[cells.offered_load_tps == selected]
    policies = [policy for policy in PUBLICATION_POLICIES if policy in set(at_load.policy)]
    if policies != PUBLICATION_POLICIES:
        raise SystemExit(f"Required four-system publication policies are missing: {set(PUBLICATION_POLICIES) - set(policies)}")
    centers=[]; lower=[]; upper=[]
    for policy in policies:
        frame = at_load[at_load.policy == policy]
        if policy == "charon_frl_frozen": center, interval = crossed_ci(frame, "mean_evaluation_utility", rng)
        else: center, interval = one_axis_ci(frame.mean_evaluation_utility, rng)
        centers.append(center); lower.append(center-interval[0]); upper.append(interval[1]-center)
    fig, ax = plt.subplots(figsize=(10, 5.2)); colors=["#2455A4" if p=="charon_frl_frozen" else "#9AA4B2" for p in policies]
    ax.bar(range(len(policies)), centers, yerr=np.asarray([lower, upper]), capsize=3, color=colors)
    ax.set_xticks(range(len(policies)), [LABELS[p] for p in policies], rotation=30, ha="right")
    ax.set_ylabel("Fixed balanced evaluation utility"); ax.grid(axis="y", alpha=.25)
    ax.set_title(f"Crossed held-out FRL evaluation at {selected:.3g} tx/s")
    save(fig, output, "scenario1_frl_heldout_primary_utility")

    aggregate = pd.DataFrame(analysis["aggregates"])
    if len(loads) > 1:
        fig, axes = plt.subplots(1, 2, figsize=(12, 4.8))
        for policy in policies:
            rows = aggregate[aggregate.policy == policy].sort_values("offered_load_tps")
            width=2.6 if policy=="charon_frl_frozen" else 1.1; alpha=1 if policy=="charon_frl_frozen" else .65
            axes[0].plot(rows.offered_load_tps, rows.mean_delivered_throughput_tps, marker="o", lw=width, alpha=alpha, label=LABELS[policy])
            axes[1].plot(rows.offered_load_tps, rows.mean_p95_e2e_ms, marker="o", lw=width, alpha=alpha)
        axes[0].plot(loads, loads, "k--", lw=1, label="Offered=delivered")
        axes[0].legend(fontsize=7, ncol=2); axes[0].set_ylabel("Delivered throughput (tx/s)")
        axes[1].set_ylabel("Mean p95 routing latency (ms)")
        for ax in axes: ax.set_xlabel("Offered load (tx/s)"); ax.set_xscale("log", base=2); ax.grid(alpha=.25)
        axes[1].set_yscale("log"); fig.suptitle("Frozen FRL global models: offered-load sensitivity")
        save(fig, output, "scenario1_frl_heldout_load_sweep")
    print(f"Scenario 1 FRL held-out plots written to {output}")

if __name__ == "__main__": main()
