"""Export compact Scenario 1 tables from frozen canonical summaries.

Uses only the Python standard library so table export remains independent of the
plotting environment. It selects/reshapes existing summaries and never fills in
missing experiment rows.
"""

from collections import defaultdict
from pathlib import Path
import csv
import json

ROOT = Path(__file__).resolve().parents[1]
EVIDENCE = ROOT / "evidence" / "scenario1-heldout"
PLAN = json.loads((ROOT / "configs" / "analysis-plan.json").read_text(encoding="utf-8"))
FROZEN_PLAN = PLAN["scenario1FrozenFrl"]
NOMINAL = EVIDENCE / FROZEN_PLAN["nominalRunId"]
COMBINED = EVIDENCE / FROZEN_PLAN["combinedIndexRunId"]
OUT_NOMINAL = ROOT / "metrics" / "scenario1_frl_heldout"
OUT_LOAD = ROOT / "metrics" / "scenario1_frl_load"
PUBLICATION_POLICIES = {
    "charon_frl_frozen", "acheron_static", "layerzero_reconfigured", "zkbridge"
}


def require(paths):
    missing = [str(path) for path in paths if not path.exists()]
    if missing:
        raise SystemExit("Scenario 1 publication tables are blocked; missing:\n- " + "\n- ".join(missing))


def read_rows(path):
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        return list(csv.DictReader(handle))


def write_rows(path, rows, fields):
    with path.open("w", encoding="utf-8", newline="") as handle:
        writer = csv.DictWriter(handle, fieldnames=fields, lineterminator="\n")
        writer.writeheader()
        for row in rows:
            writer.writerow({field: row.get(field, "") for field in fields})


def main():
    nominal_aggregate = NOMINAL / "scenario1_frl_policy_aggregate.csv"
    nominal_pairs = NOMINAL / "scenario1_frl_paired_comparisons.csv"
    load_aggregate = COMBINED / "scenario1_frl_policy_aggregate.csv"
    load_capacity = COMBINED / "scenario1_frl_load_capacity.csv"
    load_cells = COMBINED / "scenario1_frl_heldout_cell_summary.csv"
    require([nominal_aggregate, nominal_pairs, load_aggregate, load_capacity, load_cells])
    OUT_NOMINAL.mkdir(parents=True, exist_ok=True)
    OUT_LOAD.mkdir(parents=True, exist_ok=True)

    aggregate = [row for row in read_rows(nominal_aggregate)
                 if row["policy"] in PUBLICATION_POLICIES]
    primary_fields = [
        "policy", "n_training_models", "n_evaluation_seeds", "observations",
        "mean_evaluation_utility", "mean_median_e2e_ms", "mean_p95_e2e_ms",
        "mean_cost_gwei", "mean_delivered_throughput_tps", "sustainable_cell_rate",
    ]
    write_rows(OUT_NOMINAL / "scenario1_primary_policy_table.csv", aggregate, primary_fields)

    pairs = [row for row in read_rows(nominal_pairs)
             if row["baseline"] in {"acheron_static", "layerzero_reconfigured", "zkbridge"}]
    pair_fields = list(pairs[0]) if pairs else []
    write_rows(OUT_NOMINAL / "scenario1_primary_paired_effects.csv", pairs, pair_fields)

    capacity = [row for row in read_rows(load_capacity)
                if row["policy"] in PUBLICATION_POLICIES]
    write_rows(OUT_LOAD / "scenario1_load_capacity.csv", capacity, list(capacity[0]))

    charon_load = [row for row in read_rows(load_aggregate) if row["policy"] == "charon_frl_frozen"]
    write_rows(OUT_LOAD / "scenario1_charon_load_response.csv", charon_load, list(charon_load[0]))

    groups = defaultdict(list)
    for row in read_rows(load_cells):
        if row["policy"] != "charon_frl_frozen":
            continue
        load = float(row["offered_load_tps"])
        if load not in {40.0, 60.0, 80.0}:
            continue
        groups[(load, int(row["training_model_seed"]))].append(row)

    instability = []
    for (load, training_seed), rows in sorted(groups.items()):
        def mean(field):
            return sum(float(row[field]) for row in rows) / len(rows)
        instability.append({
            "offered_load_tps": f"{load:g}",
            "training_model_seed": training_seed,
            "heldout_workloads": len({row["evaluation_seed"] for row in rows}),
            "sustainable_rate": sum(
                row["sustainable_under_declared_criterion"].strip().lower() == "true"
                for row in rows
            ) / len(rows),
            "mean_utility": mean("mean_evaluation_utility"),
            "mean_p95_e2e_ms": mean("p95_e2e_ms"),
            "mean_delivered_throughput_tps": mean("delivered_throughput_tps"),
        })
    instability_fields = [
        "offered_load_tps", "training_model_seed", "heldout_workloads", "sustainable_rate",
        "mean_utility", "mean_p95_e2e_ms", "mean_delivered_throughput_tps",
    ]
    write_rows(OUT_LOAD / "scenario1_training_seed_instability.csv", instability, instability_fields)
    print(f"Scenario 1 publication tables written to {OUT_NOMINAL} and {OUT_LOAD}")


if __name__ == "__main__":
    main()
