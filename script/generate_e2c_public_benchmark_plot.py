import json
from pathlib import Path

import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
RUN = ROOT / "evidence" / "e2c-benchmark" / "e2c-public-benchmark-canonical-01"
summary = json.loads((RUN / "summary.json").read_text(encoding="utf-8"))
operations = pd.read_csv(RUN / "operation-breakdown.csv")

plt.rcParams.update({"font.size": 9, "axes.titlesize": 10, "axes.labelsize": 9})
fig, axes = plt.subplots(1, 2, figsize=(11.4, 4.1), gridspec_kw={"width_ratios": [1.02, 1.28]})

phase_specs = [
    ("Snapshot $\\rightarrow$ proposal", "snapshot_to_proposal_s", "#5B8FF9"),
    ("Challenge window", "inference_challenge_s", "#5AD8A6"),
    ("Finalize $\\rightarrow$ route", "post_finalize_to_route_s", "#F6BD16"),
    ("Route $\\rightarrow$ destination execution", "route_to_destination_execution_s", "#E8684A"),
    ("Destination confirmation policy", "destination_confirmation_s", "#6DC8EC"),
]
left = 0.0
for label, key, color in phase_specs:
    value = summary["metrics"][key]["mean"]
    axes[0].barh([0], [value], left=left, color=color, height=0.48, label=label)
    if value >= 18:
        axes[0].text(left + value / 2, 0, f"{value:.1f}s", ha="center", va="center", fontsize=8)
    left += value
axes[0].set_yticks([])
axes[0].set_xlabel("Receipt block-timestamp span (s)")
axes[0].set_title("(a) Full lifecycle decomposition (n=10)")
axes[0].grid(axis="x", alpha=0.25)
axes[0].legend(loc="upper center", bbox_to_anchor=(0.5, -0.22), ncol=2,
               frameon=False, fontsize=7.5)
axes[0].text(0.99, 0.78, f"Mean total: {left:.1f}s\nSuccess: 10/10",
             transform=axes[0].transAxes, ha="right", va="top", fontsize=8)

order = ["authorize_snapshot", "propose_inference", "finalize_inference",
         "withdraw_proposer_bond", "select_route", "dispatch", "confirm_source",
         "destination_execute", "confirm_destination_execution", "confirm_destination_finality"]
labels = {"authorize_snapshot": "Authorize snapshot", "propose_inference": "Propose inference",
          "finalize_inference": "Finalize inference", "withdraw_proposer_bond": "Withdraw bond",
          "select_route": "Select route", "dispatch": "Dispatch",
          "confirm_source": "Confirm source", "destination_execute": "Destination execute",
          "confirm_destination_execution": "Attest dest. execution",
          "confirm_destination_finality": "Attest dest. finality"}
operations["rank"] = operations["operation"].map({name: i for i, name in enumerate(order)})
operations = operations.sort_values("rank", ascending=False)
colors = operations["scope"].map({"epoch_shared": "#4C78A8", "per_message": "#F58518"})
axes[1].barh([labels[name] for name in operations["operation"]],
             operations["mean_gas"] / 1000, color=colors)
for index, value in enumerate(operations["mean_gas"] / 1000):
    axes[1].text(value + 7, index, f"{value:.0f}k", va="center", fontsize=7.5)
axes[1].set_xlim(0, max(operations["mean_gas"] / 1000) * 1.18)
axes[1].set_xlabel("Mean gas used (thousands)")
axes[1].set_title("(b) Unbatched gas breakdown (n=10)")
axes[1].tick_params(axis="y", labelsize=8)
axes[1].grid(axis="x", alpha=0.25)
from matplotlib.patches import Patch
axes[1].legend(handles=[Patch(color="#4C78A8", label="Epoch-shared"),
                        Patch(color="#F58518", label="Per-message")],
               loc="lower right", frameon=False, fontsize=8)

fig.suptitle("CHARON public-testnet end-to-end lifecycle benchmark", fontsize=12, y=0.995)
fig.subplots_adjust(left=0.075, right=0.985, top=0.86, bottom=0.29, wspace=0.43)
plots = RUN / "plots"
plots.mkdir(parents=True, exist_ok=True)
for extension in ("png", "pdf"):
    target = plots / f"e2c_public_testnet_benchmark.{extension}"
    fig.savefig(target, dpi=300 if extension == "png" else None, bbox_inches="tight")
assets = ROOT / "assets"
assets.mkdir(exist_ok=True)
for extension in ("png", "pdf"):
    source = plots / f"e2c_public_testnet_benchmark.{extension}"
    (assets / f"e2c_public_testnet_benchmark.{extension}").write_bytes(source.read_bytes())
plt.close(fig)
print(f"E2C public benchmark figure written to {plots}")
