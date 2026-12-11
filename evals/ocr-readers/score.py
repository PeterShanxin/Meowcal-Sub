"""Publish text-free counts for each language from a completed native run."""
import argparse
import csv
import json
from pathlib import Path
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "realtime-subtitles"))
from reader_score import combine, failures, leg


def score(root):
    run = json.loads((root / "run.json").read_text(encoding="utf-8"))
    if run["practiceOnly"]:
        raise ValueError("Admission requires a full held-out run")
    gate = json.loads((HERE / "gate.json").read_text())
    rows = csv.DictReader((HERE / "dialogue.tsv").read_text(encoding="utf-8").splitlines(), delimiter="\t")
    truth = {r["tag"]: r for r in rows}
    results = []
    for pair in run["plan"]:
        record = {**pair}
        for lane in ("baseline","candidate"):
            reads = []
            for i, name in enumerate(gate["order"]):
                if lane != name or not pair[lane]:
                    continue
                key = f"{pair['tag']}_{pair['candidate'].replace(':','-')}_{i}_{lane}"
                reads.append(leg(root / key, truth[pair["tag"]], gate, pair[lane]))
            record[lane+"Metrics"] = combine(reads) if reads else None
        base, candidate = record["baselineMetrics"], record["candidateMetrics"]
        reasons = sorted({p for side in (base,candidate) if side for l in side["legs"] for p in l["problems"]})
        shapes = {tuple(size) for side in (base,candidate) if side for l in side["legs"] for size in l["dimensions"]}
        if len(shapes) != 1:
            reasons.append("Capture dimensions changed")
        if base is None:
            reasons.append("Shipping baseline unavailable")
        if reasons:
            status = "unverified"
        else:
            reasons = failures(base, candidate, gate)
            status = "fail" if reasons else "pass"
        record.update(status=status,reasons=reasons)
        results.append(record)
    return {k: v for k,v in run.items() if k != "plan"} | {"results":results}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_text(json.dumps(score(args.run),indent=2)+"\n",encoding="utf-8")
