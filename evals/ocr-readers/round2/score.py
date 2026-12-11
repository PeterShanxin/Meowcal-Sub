"""Score only complete, quiet native comparisons against the preregistered dialogue."""
import argparse
import bisect
from collections import Counter, defaultdict
import csv
import hashlib
import json
import math
from pathlib import Path
import statistics
import sys
import unicodedata

from errors import alignment
from metrics import draws, quality, quality_decision, repeat

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "realtime-subtitles"))
from reader_score import distance, failures, timings


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def frame_cue(media_time, gate):
    amend = gate["amendment"]
    length = gate["cueSeconds"]*amend["framesPerSecond"]
    cue, frame = divmod(round(media_time*amend["framesPerSecond"]), length)
    if cue == 0:
        return None
    clip, line = divmod(cue-1, amend["linesPerClip"])
    settled = amend["settledStartFrame"] <= frame < amend["settledEndFrameExclusive"]
    return f"{clip+1}-{line+1}", "settled" if settled else "transition"


def measure(directory, truth, gate, tag, reader, audit_errors, clip=1):
    playback = load(directory/"playback.json")
    trace = [json.loads(line) for line in (directory/"reads.jsonl").read_text(encoding="utf-8").splitlines()]
    if (playback["practiceOnly"] or playback["tag"] != tag or playback["reader"] != reader
            or trace[0]["reader"] != reader):
        raise ValueError("Reader or fixture mismatch")
    frames = playback["frames"]
    utc = [f["utc"] for f in frames]
    duration = (len(truth)+1)*gate["cueSeconds"]
    if (not frames or utc != sorted(utc) or playback["duration"] != duration
            or frames[-1]["media"] < duration-.2):
        raise ValueError("Incomplete playback timeline")
    loads = [x.get("ms", 0) for x in playback["translations"]]
    if len(loads) != len(truth) or any(v <= 0 for v in loads):
        raise ValueError("Missing fixed translation workload")
    captures, values, samples = {}, defaultdict(list), []
    first_ms = next(r["ms"] for r in trace[1:] if r["visible"])
    for r in trace[1:]:
        if not utc[0] <= r["utcMs"] < playback["endUtc"]:
            continue
        scene = frame_cue(frames[bisect.bisect_right(utc, r["utcMs"])-1]["media"], gate)
        if scene is None:
            continue
        _, line = scene[0].split("-")
        scene = (f"{clip}-{line}", scene[1])
        if not r["visible"] or [r["width"], r["height"]] != [960,96]:
            raise ValueError("Captured the wrong screen region")
        if not math.isfinite(r["ms"]) or r["ms"] < 0:
            raise ValueError("Invalid elapsed time")
        captures[r["id"]] = scene[0]
        values[scene].append(unicodedata.normalize("NFC", r["text"]))
        samples.append(r["ms"])
    if not captures or list(captures) != list(range(min(captures), max(captures)+1)):
        raise ValueError("Missing capture in held-out playback")
    delivered = set()
    for event in playback["events"]:
        key = captures.get(event["captureId"])
        if (key and event["displayState"] == "translated" and event["translated"].strip()
                and unicodedata.normalize("NFC", event["original"]) == truth[key]):
            delivered.add(key)
    errors = {phase:Counter() for phase in ("settled","transition")}
    examples = {phase:Counter() for phase in errors}
    cues = {}
    for key, ref in truth.items():
        cue = dict(overlay=key in delivered)
        for phase in errors:
            reads = values[key,phase]
            scored = reads or ([""] if phase == "settled" else [])
            edits = 0
            for value, count in Counter(scored).items():
                if audit_errors:
                    kinds, pairs = alignment(ref, value)
                    edits += sum(kinds.values())*count
                    for k,v in kinds.items():
                        errors[phase][k] += v*count
                    for k,v in pairs.items():
                        examples[phase][k] += v*count
                elif ref != value:
                    edits += distance(ref, value)*count
            cue[phase] = dict(reads=len(reads), scored=len(scored), chars=len(ref)*len(scored),
                              edits=edits, exact=scored.count(ref), distinct=len(set(scored)))
        cues[key] = cue
    return dict(cues=cues, samples=samples, loads=loads, initMs=trace[0]["initMs"],
                firstMs=first_ms, errors=errors, examples=examples, videoFrames=len(frames))


def lane(legs, gate, samples):
    confidence = gate["amendment"]["confidence"]
    settled = quality(legs, "settled", samples, confidence)
    counts = [c for leg in legs for c in leg["cues"].values()]
    timing = timings([ms for leg in legs for ms in leg.pop("samples")])
    errors = {k:sum((leg["errors"][k] for leg in legs),Counter()) for k in ("settled","transition")}
    pairs = {k:sum((leg["examples"][k] for leg in legs),Counter()).most_common(5) for k in errors}
    transition = quality(legs, "transition", samples, confidence)
    for leg in legs:
        leg.pop("errors")
        leg.pop("examples")
    return dict(settled=settled, transition=transition, repeat=repeat(legs), timing=timing,
                errors=errors, pairs=pairs, medianDistinct=statistics.median(c["settled"]["distinct"] for c in counts),
                overlay=sum(c["overlay"] for c in counts), opportunities=len(counts), legs=legs)


def checked_block(directory, tag, reader, clip, identity):
    attempt = directory / load(directory/"accepted.json")["attempt"]
    guard = load(attempt/"load.json")
    if (guard["violations"] or guard["exit"] or guard["samples"] < 2 or len(guard["preflight"]) < 3
            or any(s["classes"] for s in guard["preflight"])):
        raise ValueError("Missing clean workload check")
    run = load(attempt/"native/run.json")
    if run["practiceOnly"] or len(run["plan"]) != 1 or any(run[k] != identity[k] for k in ("app","core","media")):
        raise ValueError("Native run identity mismatch")
    pair, = run["plan"]
    if (pair["candidate"] != reader or pair["tag"] != tag or guard["clip"] != clip
            or pair["clip"] != f"{tag}-block{clip}.webm"):
        raise ValueError("Unexpected comparison")
    rejected = [dict(load(f), attempt=f.parent.name) for f in sorted(directory.glob("attempt-*/load.json")) if f.parent != attempt]
    return attempt, pair, run["architecture"], guard, rejected


def join_clips(parts):
    merged = dict(cues={}, samples=[], loads=[], videoFrames=0)
    for p in parts:
        merged["cues"].update(p["cues"])
        for k in ("samples", "loads"):
            merged[k].extend(p[k])
        merged["videoFrames"] += p["videoFrames"]
    if len(parts) != 4 or len(merged["cues"]) != 40:
        raise ValueError("Every repeat must include four distinct clips and forty cues")
    merged["coldByClip"] = [{k:p[k] for k in ("initMs","firstMs")} for p in parts]
    for k in ("initMs","firstMs"):
        merged[k] = statistics.median(p[k] for p in parts)
    for k in ("errors","examples"):
        merged[k] = {phase:sum((p[k][phase] for p in parts), Counter()) for phase in ("settled","transition")}
    return merged


def score(directory, tag, reader, truth, gate, samples, latin, identity):
    blocks = [checked_block(directory/f"clip-{c}",tag,reader,c,identity) for c in range(1,5)]
    _, pair, arch, _, _ = blocks[0]
    if any(b[1]["baseline"] != pair["baseline"] or b[2] != arch for b in blocks):
        raise ValueError("Inconsistent baseline or architecture across clips")
    result = dict(tag=tag, baseline=pair["baseline"], candidate=reader, architecture=arch,
                  clips=[{k:b[1][k] for k in ("clip","sha256")} for b in blocks],
                  latinBaselineAudit=latin and pair["baseline"] == "embedded", blockLoad=[b[3] for b in blocks],
                  discarded=[a for b in blocks for a in b[4]])
    for name in ("baseline", "candidate"):
        if not pair[name]:
            result[name+"Metrics"] = None
            continue
        legs = []
        for i, side in enumerate(gate["order"]):
            if side == name:
                parts = []
                for clip,(attempt,*_) in enumerate(blocks,1):
                    path = attempt / "native" / f"{tag}_{reader.replace(':','-')}_{i}_{name}"
                    reference = {k:v for k,v in truth.items() if k.startswith(f"{clip}-")}
                    try:
                        parts.append(measure(path,reference,gate,tag,pair[name],latin and name=="baseline",clip))
                    except (ValueError, KeyError, OSError) as exc:
                        raise ValueError(f"{tag} {reader}, clip {clip}, leg {i}: {exc}") from exc
                legs.append(join_clips(parts))
        result[name+"Metrics"] = lane(legs, gate, samples)
    base, trial = result["baselineMetrics"], result["candidateMetrics"]
    status = quality_decision(trial["settled"], gate)
    result["qualityDecision"] = status
    result["reasons"] = []
    if base is None:
        status = "baseline pending"
    else:
        # Confidence intervals replace both point-estimate checks. All other limits remain frozen.
        comparisons = dict(**trial, cer=trial["settled"]["cer"], exactRate=trial["settled"]["exactRate"])
        result["reasons"] = [x for x in failures(base, comparisons, gate) if x not in ("CER", "exact")]
        if result["reasons"]:
            status = "fail"
    result["decision"] = status
    return result


def main(root, partial=False):
    identity = load(root/"identity.json")
    for path,key in [(HERE/"dialogue.tsv","corpus"),(HERE.parent/"gate.json","gate")]:
        if hashlib.sha256(path.read_bytes()).hexdigest() != identity[key]:
            raise ValueError(f"Changed {key} after acquisition")
    gate = load(HERE.parent/"gate.json")
    samples = draws(gate["amendment"])
    truth = defaultdict(dict)
    with (HERE/"dialogue.tsv").open(encoding="utf-8") as stream:
        for row in csv.DictReader(stream, delimiter="\t"):
            truth[row["tag"]][row["clip"]+"-"+row["line"]] = unicodedata.normalize("NFC", row["text"])
    registry = load(HERE.parents[2]/"core/config/language-registry.v1.json")
    latin = {r["tag"] for r in registry["languages"] if r["script"]=="Latn"}
    results = []
    pending = []
    for tag, reader in identity["plan"]:
        expected = [f"{c}-{n}" for c in range(1,5) for n in range(1,11)]
        if list(truth[tag]) != expected or len(set(truth[tag].values())) != 40:
            raise ValueError("Expected forty distinct ordered held-out lines")
        folder = root/(tag+"_"+reader.replace(":", "-"))
        if partial and not all((folder/f"clip-{i}"/"accepted.json").is_file() for i in range(1,5)):
            pending.append([tag,reader])
            continue
        results.append(score(folder, tag, reader, truth[tag],
                             gate, samples, tag in latin, identity))
    return dict(identity=identity, results=results, pending=pending)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--partial", action="store_true", help="Report only completed clean comparisons and list every pending pair")
    args = parser.parse_args()
    args.output.write_text(json.dumps(main(args.run, args.partial),separators=(",",":"))+"\n",encoding="utf-8")
