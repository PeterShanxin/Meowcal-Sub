"""Publish numeric samples without saving source text, translations or machine names."""

import argparse
import csv
import json
import math
import statistics
from pathlib import Path


def percentile(values, fraction):
    values = sorted(values)
    return values[math.ceil(fraction * len(values)) - 1]


def describe(values):
    if not values:
        return []
    return [
        round(statistics.median(values), 1),
        round(percentile(values, 0.95), 1),
        round(max(values), 1),
    ]


def summarize(inputs, output):
    with output.open("w", encoding="utf-8", newline="") as target:
        writer = csv.writer(target, lineterminator="\n")
        writer.writerow(
            [
                "run",
                "index",
                "case",
                "first_ms",
                "total_ms",
                "private_mib",
                "working_set_mib",
                "process_cpu_s_since_warmup",
                "ocr_match",
                "shown_after_onset_ms",
                "translation_done_after_scheduled_onset_ms",
            ]
        )
        for path in inputs:
            report = json.loads(path.read_text(encoding="utf-8-sig"))
            run = path.stem
            rows = [r for r in report["rows"] if not r["warmup"]]
            warm = next(r for r in report["rows"] if r["warmup"])
            for i, r in enumerate(rows):
                writer.writerow(
                    [
                        run,
                        i,
                        r["case"],
                        r["first_ms"],
                        r["total_ms"],
                        round(r["private_mib"], 1),
                        round(r["working_set_mib"], 1),
                        round(r["cpu_seconds"] - warm["cpu_seconds"], 4),
                        "",
                        "",
                        "",
                    ]
                )
            play = report.get("playback", {}).get("rows", [])
            for r in play:
                writer.writerow(
                    [
                        run,
                        r["id"],
                        "rapid",
                        r.get("first_ms"),
                        r.get("model_ms"),
                        "",
                        "",
                        "",
                        int(r["ocr_match"]),
                        r["shown_after_onset_ms"],
                        "",
                    ]
                )
            first = [r["first_ms"] for r in rows]
            total = [r["total_ms"] for r in rows]
            shown = [
                r["shown_after_onset_ms"]
                for r in play
                if r["shown_after_onset_ms"] is not None
            ]
            record = {
                "run": run,
                "n": len(rows),
                "ttft": describe(first),
                "total": describe(total),
                "ready": round(
                    report.get("process_to_ready_ms", report.get("session_load_ms", 0))
                ),
            }
            if rows:
                record.update(
                    private=round(max(r["private_mib"] for r in rows)),
                    rss=round(max(r["working_set_mib"] for r in rows)),
                    cpu=round(rows[-1]["cpu_seconds"] - warm["cpu_seconds"], 2),
                )
            if report.get("tokenize_fresh_connection_ms"):
                record["tokenize"] = describe(report["tokenize_fresh_connection_ms"])
            if "idle" in report:
                before, after = report["system_before"], report["system_warm"]
                record.update(
                    commit=round(after["commit_mib"] - before["commit_mib"]),
                    available=round(after["available_mib"] - before["available_mib"]),
                    idle_cpu=report["idle"]["cpu_s"],
                )
            if play:
                record.update(
                    observed=len(play),
                    ocr=sum(r["ocr_match"] for r in play),
                    shown=describe(shown),
                    timely=sum(x < 1000 for x in shown),
                )
            if "energy" in report:
                energy = report["energy"]
                paced = energy["rows"]
                record["energy"] = {
                    k: energy[k]
                    for k in ("period_s", "idle_before", "active", "idle_after")
                }
                record["energy"].update(
                    cues=len(paced),
                    nonempty=sum(r["nonempty"] for r in paced),
                    timely=sum(
                        r["from_onset_ms"] < energy["period_s"] * 1000 for r in paced
                    ),
                    onset_ms=describe([r["from_onset_ms"] for r in paced]),
                    total_ms=describe([r["total_ms"] for r in paced]),
                )
                for i, r in enumerate(paced):
                    writer.writerow(
                        [
                            run,
                            i,
                            r["case"],
                            r["first_ms"],
                            r["total_ms"],
                            "",
                            "",
                            "",
                            "",
                            "",
                            r["from_onset_ms"],
                        ]
                    )
            print(json.dumps(record))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(__doc__)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("inputs", type=Path, nargs="+")
    args = parser.parse_args()
    summarize(args.inputs, args.output)
