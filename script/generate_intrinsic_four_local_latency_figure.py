from __future__ import annotations

import csv
import hashlib
import json
import shutil
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np


ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / "evidence" / "intrinsic-four-local-latency-microbenchmark" / "intrinsic-four-local-latency-canonical-02"
CURRENT = ROOT / "assets" / "current"
ASSETS = ROOT / "assets"


def load_summary() -> dict[tuple[str, str], dict[str, float]]:
    rows: dict[tuple[str, str], dict[str, float]] = {}
    with (EVIDENCE / "latency_summary.csv").open(newline="", encoding="utf-8") as handle:
        for row in csv.DictReader(handle):
            candidate = row["candidateCount"] or "all"
            rows[(candidate, row["metric"])] = {
                key: float(row[key]) for key in ("medianMs", "p95Ms", "p99Ms")
            }
    return rows


def write_table(rows: dict[tuple[str, str], dict[str, float]]) -> None:
    def fmt(value: float) -> str:
        return f"{value + 1e-12:.3f}"

    columns = [
        "candidate_count", "static_request_median_ms", "static_request_p95_ms", "static_request_p99_ms",
        "charon_request_median_ms", "charon_request_p95_ms", "charon_request_p99_ms",
        "control_epoch_median_ms", "control_epoch_p95_ms", "control_epoch_p99_ms",
        "charon_amortized_median_ms", "charon_amortized_p95_ms", "charon_amortized_p99_ms",
        "incremental_request_median_ms", "incremental_amortized_median_ms",
        "amortized_median_pct_of_95ms_reference", "amortized_p99_pct_of_95ms_reference",
    ]
    table_rows = []
    for count in (3, 10, 30, 100):
        key = str(count)
        static = rows[(key, "static_maut_request_latency")]
        request = rows[(key, "charon_request_latency")]
        epoch = rows[(key, "control_epoch_update_total")]
        amortized = rows[(key, "charon_amortized_latency_per_request")]
        incremental_request = rows[(key, "incremental_request_overhead")]
        incremental_amortized = rows[(key, "incremental_amortized_overhead_vs_static")]
        table_rows.append({
            "candidate_count": count,
            "static_request_median_ms": static["medianMs"], "static_request_p95_ms": static["p95Ms"],
            "static_request_p99_ms": static["p99Ms"],
            "charon_request_median_ms": request["medianMs"], "charon_request_p95_ms": request["p95Ms"],
            "charon_request_p99_ms": request["p99Ms"],
            "control_epoch_median_ms": epoch["medianMs"], "control_epoch_p95_ms": epoch["p95Ms"],
            "control_epoch_p99_ms": epoch["p99Ms"],
            "charon_amortized_median_ms": amortized["medianMs"], "charon_amortized_p95_ms": amortized["p95Ms"],
            "charon_amortized_p99_ms": amortized["p99Ms"],
            "incremental_request_median_ms": incremental_request["medianMs"],
            "incremental_amortized_median_ms": incremental_amortized["medianMs"],
            "amortized_median_pct_of_95ms_reference": amortized["medianMs"] / 95 * 100,
            "amortized_p99_pct_of_95ms_reference": amortized["p99Ms"] / 95 * 100,
        })
    CURRENT.mkdir(parents=True, exist_ok=True)
    csv_path = CURRENT / "intrinsic_four_local_latency_table.csv"
    with csv_path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.DictWriter(handle, fieldnames=columns)
        writer.writeheader()
        writer.writerows(table_rows)
    cold = rows[("all", "cold_model_binding_setup")]
    md = [
        "| Candidates | Static request, median / P95 / P99 (ms) | CHARON request, median / P95 / P99 (ms) | Control epoch, median / P95 / P99 (ms) | CHARON amortized/request, median / P95 / P99 (ms) | Incremental amortized median (ms) |",
        "|---:|---:|---:|---:|---:|---:|",
    ]
    for row in table_rows:
        md.append(
            f"| {row['candidate_count']} | "
            f"{fmt(row['static_request_median_ms'])} / {fmt(row['static_request_p95_ms'])} / {fmt(row['static_request_p99_ms'])} | "
            f"{fmt(row['charon_request_median_ms'])} / {fmt(row['charon_request_p95_ms'])} / {fmt(row['charon_request_p99_ms'])} | "
            f"{fmt(row['control_epoch_median_ms'])} / {fmt(row['control_epoch_p95_ms'])} / {fmt(row['control_epoch_p99_ms'])} | "
            f"{fmt(row['charon_amortized_median_ms'])} / {fmt(row['charon_amortized_p95_ms'])} / {fmt(row['charon_amortized_p99_ms'])} | "
            f"{fmt(row['incremental_amortized_median_ms'])} |"
        )
    md.extend([
        "",
        f"Cold model-binding setup (excluded from hot path): {fmt(cold['medianMs'])} / {fmt(cold['p95Ms'])} / {fmt(cold['p99Ms'])} ms (median / P95 / P99).",
        "",
        "The 95 ms denominator in the CSV percentage columns is a configured provider-telemetry reference, not measured cross-chain latency.",
    ])
    (CURRENT / "intrinsic_four_local_latency_table.md").write_text("\n".join(md) + "\n", encoding="utf-8")
    for name in ("intrinsic_four_local_latency_table.csv", "intrinsic_four_local_latency_table.md"):
        shutil.copy2(CURRENT / name, ASSETS / name)


def make_figure(rows: dict[tuple[str, str], dict[str, float]]) -> None:
    plt.rcParams.update({
        "font.family": "serif", "font.serif": ["Times New Roman", "Times", "DejaVu Serif"],
        "font.size": 8, "axes.titlesize": 8, "axes.labelsize": 8,
        "legend.fontsize": 7, "xtick.labelsize": 7, "ytick.labelsize": 7,
        "pdf.fonttype": 42,
    })
    counts = np.array([3, 10, 30, 100])
    x = np.arange(len(counts))
    metrics = [
        ("static_maut_request_latency", "Static MAUT request", "#6B7280", -0.24),
        ("charon_request_latency", "CHARON request", "#1F77B4", 0.0),
        ("charon_amortized_latency_per_request", "CHARON amortized/request", "#D97706", 0.24),
    ]
    fig, axes = plt.subplots(1, 2, figsize=(7.15, 2.65), constrained_layout=True)
    ax = axes[0]
    for metric, label, color, offset in metrics:
        median = np.array([rows[(str(count), metric)]["medianMs"] for count in counts])
        p99 = np.array([rows[(str(count), metric)]["p99Ms"] for count in counts])
        ax.errorbar(x + offset, median, yerr=[np.zeros_like(median), p99 - median], fmt="o",
                    capsize=3, markersize=5, linewidth=1.4, color=color, label=label)
    ax.set_xticks(x, counts)
    ax.set_xlabel("Eligible provider candidates")
    ax.set_ylabel("Local processing latency (ms)")
    ax.set_title("(a)", fontweight="bold")
    ax.grid(axis="y", alpha=0.25)
    ax.set_ylim(0.88, 3.65)
    ax.legend(loc="upper left", frameon=False, handletextpad=0.4, columnspacing=0.8)

    ax = axes[1]
    for statistic, label, color, marker in [
        ("medianMs", "Median", "#0F766E", "o"),
        ("p95Ms", "P95", "#7C3AED", "s"),
        ("p99Ms", "P99", "#BE123C", "^"),
    ]:
        values = [rows[(str(count), "control_epoch_update_total")][statistic] for count in counts]
        ax.plot(x, values, marker=marker, markersize=5, linewidth=1.6, color=color, label=label)
    ax.set_xticks(x, counts)
    ax.set_xlabel("Eligible provider candidates")
    ax.set_ylabel("Control-epoch update latency (ms)")
    ax.set_title("(b)", fontweight="bold")
    ax.grid(alpha=0.25)
    ax.legend(loc="upper left", frameon=False)
    png = CURRENT / "intrinsic_four_local_latency_microbenchmark.png"
    pdf = CURRENT / "intrinsic_four_local_latency_microbenchmark.pdf"
    fig.savefig(png, dpi=300, bbox_inches="tight", facecolor="white")
    fig.savefig(pdf, bbox_inches="tight", facecolor="white")
    plt.close(fig)
    shutil.copy2(png, ASSETS / png.name)
    shutil.copy2(pdf, ASSETS / pdf.name)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def write_manifest() -> None:
    source_files = [
        EVIDENCE / "gate.json", EVIDENCE / "latency_summary.csv",
        EVIDENCE / "raw_samples.csv", EVIDENCE / "environment.json",
        ROOT / "configs" / "intrinsic-four-local-latency-microbenchmark-v1.json",
    ]
    output_files = [
        CURRENT / "intrinsic_four_local_latency_microbenchmark.png",
        CURRENT / "intrinsic_four_local_latency_microbenchmark.pdf",
        CURRENT / "intrinsic_four_local_latency_table.csv",
        CURRENT / "intrinsic_four_local_latency_table.md",
    ]
    manifest = {
        "schemaVersion": 1,
        "purpose": "Intrinsic-four local request/control-epoch latency figure and table",
        "visibleVersionLabels": False,
        "trainingOrRetuningPerformed": False,
        "canonicalRun": "intrinsic-four-local-latency-canonical-02",
        "sources": {str(item.relative_to(ROOT)).replace("\\", "/"): sha256_file(item) for item in source_files},
        "outputs": {item.name: sha256_file(item) for item in output_files},
    }
    target = CURRENT / "intrinsic_four_local_latency_manifest.json"
    target.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    shutil.copy2(target, ASSETS / target.name)


if __name__ == "__main__":
    summary = load_summary()
    write_table(summary)
    make_figure(summary)
    write_manifest()
    print(f"Latency table and figure written under {CURRENT}")
