"""Publication figures for the canonical Scenario 6 causal ablation."""

from pathlib import Path
import argparse
import numpy as np
import pandas as pd
import matplotlib.pyplot as plt


ARMS = [
    "local-no-controller",
    "local-controller",
    "swarm-no-controller",
    "swarm-controller",
]
LABELS = {
    "local-no-controller": "Local DQN",
    "local-controller": "Local DQN + controller",
    "swarm-no-controller": "Median federation",
    "swarm-controller": "Median federation + controller",
}
COLORS = {
    "local-no-controller": "#C44E52",
    "local-controller": "#DD8452",
    "swarm-no-controller": "#2455A4",
    "swarm-controller": "#2A9D6F",
}
LINESTYLES = {
    "local-no-controller": "-",
    "local-controller": "--",
    "swarm-no-controller": "-",
    "swarm-controller": "--",
}


def save(fig, output, name):
    fig.savefig(output / f"{name}.pdf", bbox_inches="tight")
    fig.savefig(output / f"{name}.png", dpi=300, bbox_inches="tight")
    plt.close(fig)


def metric_rows(aggregate, arm, fault_counts, metric):
    rows = aggregate[(aggregate.arm == arm) & (aggregate.metric == metric)].copy()
    rows = rows[rows.faulty_workers.isin(fault_counts)].sort_values("faulty_workers")
    if list(rows.faulty_workers.astype(int)) != list(fault_counts):
        raise SystemExit(f"Missing {arm}/{metric} fault-scale cells")
    return rows


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input-dir", required=True)
    parser.add_argument("--output-dir")
    args = parser.parse_args()
    source = Path(args.input_dir).resolve()
    analysis = source / "analysis"
    output = Path(args.output_dir).resolve() if args.output_dir else analysis / "plots"
    aggregate_file = analysis / "scenario6_ablation_aggregate_summary.csv"
    if not aggregate_file.exists():
        raise SystemExit("Run analyze_scenario6_ablation.js before plotting")
    output.mkdir(parents=True, exist_ok=True)
    aggregate = pd.read_csv(aggregate_file)

    # Figure 1: the clean 2x2 causal ablation at one faulty client.
    traces = []
    for file in source.rglob("*_steps.csv"):
        frame = pd.read_csv(file)
        if int(frame.faulty_workers.iloc[0]) != 1:
            continue
        traces.append(frame[["seed", "arm", "step", "faulty_mean_consensus_gap"]])
    if not traces:
        raise SystemExit("No fault-1 step traces were found")
    traces = pd.concat(traces, ignore_index=True)
    if set(traces.arm.unique()) != set(ARMS):
        raise SystemExit(f"Required four-arm traces are missing: {set(ARMS) - set(traces.arm.unique())}")

    fig, ax = plt.subplots(figsize=(10.2, 5.7))
    t_critical = 2.093  # 95% two-sided t interval, df=19.
    for arm in ARMS:
        rows = traces[traces.arm == arm]
        grouped = rows.groupby("step").faulty_mean_consensus_gap.agg(["mean", "std", "count"]).reset_index()
        half_width = t_critical * grouped["std"].fillna(0) / np.sqrt(grouped["count"])
        ax.plot(grouped.step, grouped["mean"], color=COLORS[arm], linestyle=LINESTYLES[arm],
                linewidth=2.4 if arm.startswith("swarm") else 1.9, label=LABELS[arm])
        ax.fill_between(grouped.step, np.maximum(grouped["mean"] - half_width, 0.02),
                        grouped["mean"] + half_width, color=COLORS[arm], alpha=0.12)
    ax.axhline(5, color="#555555", linestyle=":", linewidth=1.4, label="Recovery threshold")
    ax.set_yscale("log")
    ax.set_xlim(0, 250)
    ax.set_ylim(0.05, 40)
    ax.set_xlabel("Local training step")
    ax.set_ylabel("Fault-to-healthy consensus gap (L2, log scale)")
    ax.set_title("Scenario 6: causal decomposition of configuration recovery (1/30 faulty)")
    ax.grid(alpha=0.24, which="both")
    ax.legend(fontsize=8.5, ncol=2)
    fig.text(0.5, 0.01,
             "Mean and 95% t interval across 20 paired seeds; synthetic Non-IID observations; 125 synchronous median rounds",
             ha="center", fontsize=8, color="#555555")
    fig.tight_layout(rect=(0, 0.035, 1, 1))
    save(fig, output, "scenario6_causal_ablation")

    # Figure 2: fault-scale stability for the controller-free federated arm.
    fault_counts = [1, 5, 9, 15]
    final_gap = metric_rows(aggregate, "swarm-no-controller", fault_counts,
                            "final_faulty_mean_consensus_gap")
    first = metric_rows(aggregate, "swarm-no-controller", fault_counts,
                        "first_recovery_step_mean")
    sustained = metric_rows(aggregate, "swarm-no-controller", fault_counts,
                            "sustained_recovery_step_mean")
    recovery = metric_rows(aggregate, "swarm-no-controller", fault_counts,
                           "recovered_faulty_rate")
    stable = metric_rows(aggregate, "swarm-no-controller", fault_counts,
                         "sustained_recovery_rate")
    if not np.allclose(recovery["mean"], 1) or not np.allclose(stable["mean"], 1):
        raise SystemExit("Fault-scale recovery is not complete; inspect canonical evidence before plotting")

    fig, axes = plt.subplots(1, 2, figsize=(11.4, 4.7))
    gap_lower = final_gap["mean"] - final_gap["ci95_low"]
    gap_upper = final_gap["ci95_high"] - final_gap["mean"]
    axes[0].errorbar(fault_counts, final_gap["mean"], yerr=np.vstack([gap_lower, gap_upper]),
                     color=COLORS["swarm-no-controller"], marker="o", linewidth=2.2,
                     capsize=4)
    axes[0].set_xlabel("Simultaneously misconfigured clients (of 30)")
    axes[0].set_ylabel("Final consensus gap (L2)")
    axes[0].set_ylim(0, max(0.45, float(final_gap.ci95_high.max()) * 1.15))
    axes[0].set_title("Controller-free recovery remains stable")
    axes[0].text(0.98, 0.94, "100% final recovery\n100% sustained recovery",
                 transform=axes[0].transAxes, ha="right", va="top", fontsize=9,
                 bbox={"boxstyle": "round,pad=0.35", "facecolor": "white", "edgecolor": "#BBBBBB"})

    for rows, label, color, marker in (
        (first, "First gap <= 5", "#5577B8", "o"),
        (sustained, "20-step sustained recovery", "#2A9D6F", "s"),
    ):
        lower = rows["mean"] - rows["ci95_low"]
        upper = rows["ci95_high"] - rows["mean"]
        axes[1].errorbar(fault_counts, rows["mean"], yerr=np.vstack([lower, upper]),
                         color=color, marker=marker, linewidth=2.0, capsize=4, label=label)
    axes[1].set_xlabel("Simultaneously misconfigured clients (of 30)")
    axes[1].set_ylabel("Training step")
    axes[1].set_ylim(0, 36)
    axes[1].set_title("Recovery timing under fault scaling")
    axes[1].legend(fontsize=8.5)
    for ax in axes:
        ax.set_xticks(fault_counts)
        ax.grid(alpha=0.24)
    fig.suptitle("Scenario 6: heterogeneous honest-client configuration faults", fontsize=13)
    fig.text(0.5, 0.005,
             "Error bars are bootstrap 95% confidence intervals over 20 seeds; configuration faults are not Byzantine updates",
             ha="center", fontsize=8, color="#555555")
    fig.tight_layout(rect=(0, 0.035, 1, 0.94))
    save(fig, output, "scenario6_fault_scale")
    print(f"Scenario 6 publication figures written to {output}")


if __name__ == "__main__":
    main()
