"""Sample whole-GPU NVIDIA telemetry around one isolated benchmark process."""

import argparse
import csv
import shutil
import subprocess
import threading
import time
from pathlib import Path


def sample(output, command):
    exe = shutil.which("nvidia-smi")
    if not exe or not command:
        raise ValueError("nvidia-smi and a benchmark command are required")
    args = [
        exe,
        "-i",
        "0",
        "--query-gpu=power.draw,memory.used,utilization.gpu",
        "--format=csv,noheader,nounits",
        "--loop-ms=200",
    ]
    points = []
    start = time.perf_counter()
    with subprocess.Popen(args, stdout=subprocess.PIPE, text=True) as monitor:

        def receive():
            for line in monitor.stdout:
                points.append(
                    (time.perf_counter(), *[float(x.strip()) for x in line.split(",")])
                )

        thread = threading.Thread(target=receive, daemon=True)
        thread.start()
        try:
            time.sleep(2)
            launch = time.perf_counter()
            subprocess.run(command, check=True)
            exited = time.perf_counter()
            time.sleep(2)
        finally:
            monitor.terminate()
            monitor.wait(timeout=10)
            thread.join(timeout=5)
    with output.open("w", encoding="utf-8", newline="") as target:
        writer = csv.writer(target, lineterminator="\n")
        writer.writerow(
            ["phase", "relative_s", "board_w", "whole_gpu_mib", "gpu_percent"]
        )
        for stamp, watts, memory, gpu in points:
            phase = (
                "before" if stamp < launch else ("run" if stamp < exited else "after")
            )
            writer.writerow([phase, round(stamp - start, 3), watts, memory, gpu])
    if not any(launch <= p[0] < exited for p in points):
        raise RuntimeError("No samples during the benchmark")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    sample(args.output, args.command)
