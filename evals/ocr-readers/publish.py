"""Join the scored native and practice runs into text-free evidence and a table."""
import argparse
import json
import statistics
from pathlib import Path


def cells(pair, lane):
    metrics = pair[lane + "Metrics"]
    reader = pair[lane] or "Windows Korean (unavailable)"
    name = [pair["tag"], f"{lane} · {reader}"]
    if metrics is None:
        return name + ["—"] * 11
    timing = metrics["timing"]
    cold = [statistics.median(leg[key] for leg in metrics["legs"]) for key in ("initMs", "firstReadMs")]
    decision = "reference"
    if lane == "candidate":
        decision = pair["status"]
        if pair["reasons"]:
            decision += " (" + ", ".join(pair["reasons"]) + ")"
    return name + [
        str(timing["count"]), f"{cold[0]:.1f} / {cold[1]:.1f}",
        *(f"{timing[key]:.1f}" for key in ("medianMs", "p95Ms", "maxMs")),
        f"{100 * timing['over250Rate']:.2f}", f"{metrics['overlay']}/{metrics['opportunities']}",
        f"{100 * metrics['cer']:.2f}", f"{100 * metrics['exactRate']:.2f}",
        f"{metrics['medianDistinct']:g}", decision,
    ]


def publish(native, practice, records, table):
    if native["core"] != practice["core"]:
        raise ValueError("Native and practice results must use the same Core executable")
    metadata = {key: native[key] for key in ("architecture", "commit", "app", "core", "media", "windows")}
    metadata["example"] = practice["example"]
    rows = [metadata]
    lines = [
        "| Language | Role and reader | Reads | Cold init / first read ms | Median ms | p95 ms | Max ms | >250 ms % | Correct overlay | CER % | Exact % | Median distinct | Decision |",
        "|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
    ]
    for pair in native["results"]:
        readers = {pair["baseline"], pair["candidate"]} - {None}
        synthetic = [row for row in practice["readings"] if row["tag"] == pair["tag"] and row["reader"] in readers]
        if {row["reader"] for row in synthetic} != readers:
            raise ValueError(f"Missing practice results for {pair['tag']}")
        rows.append({**pair, "synthetic": synthetic})
        for lane in ("baseline", "candidate"):
            lines.append("| " + " | ".join(cells(pair, lane)) + " |")
    records.write_text("".join(json.dumps(row, separators=(",", ":")) + "\n" for row in rows), encoding="utf-8")
    table.write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("native_scores", "practice_scores", "records", "table"):
        parser.add_argument(name, type=Path)
    args = parser.parse_args()
    publish(json.loads(args.native_scores.read_text(encoding="utf-8")),
            json.loads(args.practice_scores.read_text(encoding="utf-8")), args.records, args.table)
