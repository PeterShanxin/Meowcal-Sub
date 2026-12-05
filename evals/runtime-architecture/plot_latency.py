"""Render the matched ARM64 and x64 inference latency distributions."""

import argparse
import csv
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.ticker import PercentFormatter


def render(samples, output):
    with samples.open(encoding="utf-8", newline="") as source:
        rows = list(csv.DictReader(source))
    fig, axes = plt.subplots(1, 2, figsize=(10, 4.25), layout="constrained")
    panels = [
        (
            "Snapdragon X Elite",
            "suite-",
            2800,
            [
                ("server-cache", "Adreno OpenCL", "#8b492b"),
                ("htp", "Hexagon NPU", "#006e70"),
            ],
        ),
        (
            "GeForce RTX 5060 Laptop",
            "rtx-",
            180,
            [("vulkan", "Vulkan", "#35568b"), ("cuda", "CUDA", "#a65522")],
        ),
    ]
    for ax, (title, prefix, xmax, lanes) in zip(axes, panels, strict=True):
        for suffix, label, color in lanes:
            data = sorted(
                float(r["total_ms"])
                for r in rows
                if r["run"].startswith(prefix) and r["run"].endswith("-" + suffix)
            )
            if not data:
                raise ValueError(f"Missing samples for {label}")
            ax.step(
                [0, *data, xmax],
                [0, *[(i + 1) / len(data) for i in range(len(data))], 1],
                where="post",
                label=f"{label}  (n={len(data)})",
                color=color,
                linewidth=2,
            )
        ax.axhline(0.95, color="#66707c", linestyle=":", linewidth=0.8)
        ax.yaxis.set_major_formatter(PercentFormatter(1))
        ax.set(
            title=title,
            xlabel="Request to completed translation (ms)",
            xlim=(0, xmax),
            ylim=(0, 1.04),
        )
        ax.set_axisbelow(True)
        ax.grid(axis="y", color="#e1e5e8", linewidth=0.8)
        ax.spines[["top", "right"]].set_visible(False)
        ax.legend(frameon=False, loc="lower right", fontsize=9)
    axes[0].set_ylabel("Share of requests completed")
    axes[0].axvline(1000, color="#9299a0", linestyle="--", linewidth=0.8)
    axes[0].text(1040, 0.04, "1 s", fontsize=9, color="#505861")
    fig.suptitle(
        "Warm subtitle translation on the same Q4_K_M model",
        fontsize=15,
        fontweight="bold",
    )
    fig.savefig(output, dpi=155, facecolor="white")
    plt.close(fig)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument("samples", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    render(args.samples, args.output)
