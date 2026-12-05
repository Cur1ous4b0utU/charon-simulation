from pathlib import Path

import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch


ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "manuscript" / "latex" / "assets"
OUT.mkdir(parents=True, exist_ok=True)


def box(ax, x, y, w, h, title, lines, color):
    patch = FancyBboxPatch(
        (x, y), w, h,
        boxstyle="round,pad=0.018,rounding_size=0.018",
        facecolor=color,
        edgecolor="#243447",
        linewidth=1.1,
    )
    ax.add_patch(patch)
    ax.text(x + w / 2, y + h - 0.050, title, ha="center", va="top",
            fontsize=8.8, fontweight="bold", color="#17202a")
    ax.text(x + w / 2, y + h - 0.122, "\n".join(lines), ha="center", va="top",
            fontsize=6.9, color="#273746", linespacing=1.28)


def arrow(ax, start, end, label=None, rad=0.0, color="#34495e"):
    arr = FancyArrowPatch(
        start, end,
        arrowstyle="-|>", mutation_scale=12,
        linewidth=1.15, color=color,
        connectionstyle=f"arc3,rad={rad}",
    )
    ax.add_patch(arr)
    if label:
        mx = (start[0] + end[0]) / 2
        my = (start[1] + end[1]) / 2 + (0.035 if rad >= 0 else -0.035)
        ax.text(mx, my, label, ha="center", va="center", fontsize=6.6,
                color=color, bbox=dict(facecolor="white", edgecolor="none", pad=1.2, alpha=0.9))


def main():
    plt.rcParams.update({
        "font.family": "DejaVu Sans",
        "pdf.fonttype": 42,
        "ps.fonttype": 42,
    })
    fig, ax = plt.subplots(figsize=(7.15, 4.0))
    ax.set_xlim(0, 1)
    ax.set_ylim(0, 1)
    ax.axis("off")

    box(ax, 0.02, 0.59, 0.19, 0.27, "Application context", [
        "deadline + budgets",
        "security/reliability needs",
        "next epoch announced",
    ], "#eaf2f8")
    box(ax, 0.28, 0.59, 0.21, 0.27, "Fast routing loop", [
        "observable telemetry",
        "eligible-relay MAUT ranking",
        "100 requests/control epoch",
    ], "#d6eaf8")
    box(ax, 0.56, 0.59, 0.20, 0.27, "Safety and swap", [
        "bounded-simplex projection",
        "rate limit: 4 points/coordinate",
        "accept update or hold",
    ], "#d5f5e3")
    box(ax, 0.83, 0.59, 0.15, 0.27, "Substrate", [
        "relay transport",
        "validity and finality",
        "destination execution",
    ], "#f9e79f")

    box(ax, 0.05, 0.12, 0.25, 0.28, "30 local SAC workers", [
        "26-D state; 4-D stochastic action",
        "actor + twin online critics",
        "non-IID + shared-coverage shards",
        "DAgger only during training",
    ], "#f5eef8")
    box(ax, 0.38, 0.12, 0.24, 0.28, "Robust federation", [
        "20 rounds; one episode/worker",
        "10-step geometric median",
        "62,218 actor/Q1/Q2 parameters",
        "aggregate feeds the next round",
    ], "#ebdef0")
    box(ax, 0.70, 0.12, 0.25, 0.28, "Optimistic proof profile", [
        "commit fixed-point Weiszfeld trace",
        "four challenge circuit types",
        "DA + honest challenger assumed",
        "swap after challenge window",
    ], "#fdebd0")

    arrow(ax, (0.21, 0.725), (0.28, 0.725), "request")
    arrow(ax, (0.49, 0.725), (0.56, 0.725), "update")
    arrow(ax, (0.76, 0.725), (0.83, 0.725), "relay")
    arrow(ax, (0.83, 0.625), (0.49, 0.625), "outcomes", rad=-0.10)

    arrow(ax, (0.30, 0.26), (0.38, 0.26), "tensors")
    arrow(ax, (0.62, 0.26), (0.70, 0.26), "commit")
    arrow(ax, (0.70, 0.19), (0.62, 0.19), "resolution", rad=-0.12)
    arrow(ax, (0.50, 0.40), (0.66, 0.59), "frozen actor")
    arrow(ax, (0.39, 0.59), (0.23, 0.40), "experience", rad=0.08)

    ax.text(0.50, 0.94, "CHARON V2.9.4: autonomous cumulative federated SAC control",
            ha="center", va="center", fontsize=10.8, fontweight="bold")
    ax.text(0.50, 0.045,
            "DAO sets bootstrap/emergency policy only; it does not reset operational weights each epoch.",
            ha="center", va="center", fontsize=7.2, style="italic", color="#34495e")

    fig.tight_layout(pad=0.35)
    for suffix in ("pdf", "png"):
        fig.savefig(OUT / f"charon_v294_architecture.{suffix}", dpi=300, bbox_inches="tight")
    plt.close(fig)


if __name__ == "__main__":
    main()
