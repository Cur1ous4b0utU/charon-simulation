"""Publication-ready plots for the frozen Scenario 1 held-out protocol."""

from pathlib import Path
import argparse
import json
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt


LABELS = {
    "charon_frozen": "Charon (frozen DQN)",
    "acheron_static": "Acheron (static MAUT)",
    "random": "Random",
    "oracle": "Oracle",
    "layerzero_static": "LayerZero static (sim.)",
    "layerzero_reconfigured": "LayerZero reconfigured (sim.)",
    "zkbridge": "zkBridge fixed path (sim.)",
    "contextual_bandit": "Contextual bandit",
}


def save(fig, output_dir: Path, name: str):
    fig.tight_layout()
    fig.savefig(output_dir / f"{name}.pdf", bbox_inches="tight")
    fig.savefig(output_dir / f"{name}.png", dpi=300, bbox_inches="tight")
    plt.close(fig)


def bootstrap_mean(values, rng, samples=10000):
    values = np.asarray(values, dtype=float)
    draws = rng.choice(values, size=(samples, len(values)), replace=True).mean(axis=1)
    return float(values.mean()), np.quantile(draws, [0.025, 0.975])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input-dir", required=True)
    parser.add_argument("--output-dir")
    parser.add_argument("--seed", type=int, default=20260722)
    args = parser.parse_args()
    input_dir = Path(args.input_dir).resolve()
    output_dir = Path(args.output_dir).resolve() if args.output_dir else input_dir / "plots"
    summary_file = input_dir / "scenario1_heldout_seed_summary.csv"
    analysis_file = input_dir / "scenario1_heldout_analysis.json"
    if not summary_file.exists() or not analysis_file.exists():
        raise SystemExit("Run held-out evaluation and analysis before plotting")
    output_dir.mkdir(parents=True, exist_ok=True)
    data = pd.read_csv(summary_file)
    analysis = json.loads(analysis_file.read_text(encoding="utf-8"))
    rng = np.random.default_rng(args.seed)
    policies = list(dict.fromkeys(data["policy"]))
    loads = sorted(data["offered_load_tps"].unique())

    # Primary endpoint with seed-level 95% bootstrap confidence intervals.
    selected_load = loads[0] if len(loads) > 1 else loads[0]
    subset = data[data["offered_load_tps"] == selected_load]
    means, low, high = [], [], []
    for policy in policies:
        center, interval = bootstrap_mean(subset.loc[subset.policy == policy, "mean_evaluation_utility"], rng)
        means.append(center); low.append(center - interval[0]); high.append(interval[1] - center)
    fig, ax = plt.subplots(figsize=(10, 5.2))
    colors = ["#2455A4" if policy == "charon_frozen" else "#9AA4B2" for policy in policies]
    ax.bar(range(len(policies)), means, yerr=np.asarray([low, high]), capsize=3, color=colors)
    ax.set_xticks(range(len(policies)), [LABELS.get(p, p) for p in policies], rotation=30, ha="right")
    ax.set_ylabel("Fixed balanced evaluation utility")
    ax.set_title(f"Held-out routing utility at offered load {selected_load:.3g} tx/s")
    ax.grid(axis="y", alpha=0.25)
    save(fig, output_dir, "scenario1_heldout_primary_utility")

    # Utility/latency trade-off; it intentionally avoids a universal winner rank.
    grouped = subset.groupby("policy", as_index=False).agg(
        utility=("mean_evaluation_utility", "mean"),
        p95=("p95_e2e_ms", "mean"),
        cost=("mean_cost_gwei", "mean"),
    )
    fig, ax = plt.subplots(figsize=(8.2, 5.5))
    for _, row in grouped.iterrows():
        size = 35 + row["cost"] * 2
        color = "#2455A4" if row.policy == "charon_frozen" else "#9AA4B2"
        ax.scatter(row.p95, row.utility, s=size, color=color, alpha=0.85)
        ax.annotate(LABELS.get(row.policy, row.policy), (row.p95, row.utility), xytext=(5, 4), textcoords="offset points", fontsize=8)
    ax.set_xlabel("Mean seed-level p95 routing latency (ms; lower is better)")
    ax.set_ylabel("Fixed balanced evaluation utility (higher is better)")
    ax.set_title("Held-out trade-off (marker area increases with synthetic cost)")
    ax.grid(alpha=0.25)
    save(fig, output_dir, "scenario1_heldout_tradeoff")

    if len(loads) > 1:
        aggregate = pd.DataFrame(analysis["aggregates"])
        fig, axes = plt.subplots(1, 2, figsize=(12, 4.8))
        for policy in policies:
            rows = aggregate[aggregate.policy == policy].sort_values("offered_load_tps")
            width = 2.4 if policy == "charon_frozen" else 1.1
            alpha = 1 if policy == "charon_frozen" else 0.65
            axes[0].plot(rows.offered_load_tps, rows.mean_delivered_throughput_tps, marker="o", lw=width, alpha=alpha, label=LABELS.get(policy, policy))
            axes[1].plot(rows.offered_load_tps, rows.mean_p95_e2e_ms, marker="o", lw=width, alpha=alpha)
        axes[0].plot(loads, loads, "k--", lw=1, label="Offered=delivered")
        axes[0].set_xlabel("Offered load (tx/s)"); axes[0].set_ylabel("Delivered throughput (tx/s)")
        axes[1].set_xlabel("Offered load (tx/s)"); axes[1].set_ylabel("Mean seed-level p95 latency (ms)")
        axes[0].set_xscale("log", base=2); axes[1].set_xscale("log", base=2); axes[1].set_yscale("log")
        axes[0].grid(alpha=0.25); axes[1].grid(alpha=0.25)
        axes[0].legend(fontsize=7, ncol=2)
        fig.suptitle("Frozen-policy offered-load sensitivity (discrete-event simulation)")
        save(fig, output_dir, "scenario1_heldout_load_sweep")

    print(f"Scenario 1 held-out plots written to {output_dir}")


if __name__ == "__main__":
    main()
