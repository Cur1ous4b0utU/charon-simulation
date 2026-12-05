"""One compact two-panel publication figure for paired Scenario 4 evidence."""

from pathlib import Path
import argparse
import pandas as pd
import matplotlib.pyplot as plt


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input-dir", required=True)
    parser.add_argument("--output-dir")
    args = parser.parse_args()
    source = Path(args.input_dir).resolve()
    output = Path(args.output_dir).resolve() if args.output_dir else source / "plots"
    aggregate_file = source / "scenario4_paired_aggregate.csv"
    if not aggregate_file.exists():
        raise SystemExit("Run analyze_scenario4_paired.js before plotting")
    output.mkdir(parents=True, exist_ok=True)
    data = pd.read_csv(aggregate_file)
    labels = {"dual_loop": "Charon Dual-loop", "single_loop": "Single-loop"}
    colors = {"dual_loop": "#2455A4", "single_loop": "#D44E41"}
    markers = {"dual_loop": "o", "single_loop": "s"}

    fig, axes = plt.subplots(1, 2, figsize=(11.5, 4.5))
    for policy in ("dual_loop", "single_loop"):
        rows = data[data.policy == policy].sort_values("offered_load_tps")
        axes[0].plot(rows.offered_load_tps, rows.mean_delivered_throughput_tps,
                     color=colors[policy], marker=markers[policy], linewidth=2.2,
                     label=labels[policy])
        axes[0].fill_between(rows.offered_load_tps, rows.throughput_ci95_low,
                             rows.throughput_ci95_high, color=colors[policy], alpha=0.14)
        axes[1].plot(rows.offered_load_tps, rows.mean_p95_e2e_ms,
                     color=colors[policy], marker=markers[policy], linewidth=2.2,
                     label=labels[policy])
        axes[1].fill_between(rows.offered_load_tps, rows.p95_ci95_low,
                             rows.p95_ci95_high, color=colors[policy], alpha=0.14)

    loads = sorted(data.offered_load_tps.unique())
    axes[0].plot(loads, loads, color="#333333", linestyle="--", linewidth=1.1,
                 label="Offered = delivered")
    axes[0].set_ylabel("Delivered throughput (tx/s)")
    axes[1].set_ylabel("Mean p95 end-to-end latency (ms)")
    axes[1].set_yscale("log")
    for ax in axes:
        ax.set_xlabel("Offered load (tx/s)")
        ax.set_xscale("log", base=2)
        ax.grid(alpha=0.25)
        ax.legend(fontsize=8)
    axes[0].set_title("Routing capacity under background aggregation")
    axes[1].set_title("Tail-latency impact of control-plane blocking")
    fig.suptitle("Scenario 4: paired common-trace timescale sensitivity", fontsize=13)
    fig.text(0.5, 0.005, "Synthetic aggregation windows (8-15 s every 30 s); not measured FedAvg/proof latency",
             ha="center", fontsize=8, color="#555555")
    fig.tight_layout(rect=(0, 0.035, 1, 0.95))
    for suffix in ("png", "pdf"):
        fig.savefig(output / f"scenario4_paired_timescale.{suffix}", dpi=300, bbox_inches="tight")
    plt.close(fig)
    print(f"Scenario 4 paired figure written to {output}")


if __name__ == "__main__":
    main()
