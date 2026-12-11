"""Score native captures and overlay receipts against the frozen reader timeline."""
import bisect
import json
import math
import statistics
import unicodedata


def distance(ref, got):
    row = list(range(len(got) + 1))
    for i, a in enumerate(ref, 1):
        next_row = [i]
        for j, b in enumerate(got, 1):
            next_row.append(min(row[j] + 1, next_row[-1] + 1, row[j-1] + (a != b)))
        row = next_row
    return row[-1]


def timings(samples):
    ordered = sorted(samples)
    return dict(count=len(samples), medianMs=statistics.median(samples),
                p95Ms=ordered[math.ceil(.95*len(samples))-1], maxMs=max(samples),
                over250=sum(t > 250 for t in samples), over250Rate=sum(t > 250 for t in samples)/len(samples))


def leg(directory, truth, gate, reader):
    playback = json.loads((directory / "playback.json").read_text(encoding="utf-8"))
    trace = [json.loads(line) for line in (directory / "reads.jsonl").read_text(encoding="utf-8").splitlines()]
    if playback.get("practiceOnly", False) or playback["reader"] != reader or trace[0].get("reader") != reader:
        raise ValueError(f"Wrong session in {directory.name}")
    frames = playback["frames"]
    utc = [f["utc"] for f in frames]
    problems = []
    if not frames or utc != sorted(utc) or frames[-1]["media"] < playback["duration"] - .2:
        raise ValueError(f"Incomplete video in {directory.name}")
    if len(playback["translations"]) != len(gate["heldOut"]) or any("ms" not in x or x["ms"] <= 0 for x in playback["translations"]):
        problems.append("Translation workload incomplete")
    cue_keys = gate["development"] + gate["heldOut"]
    if playback["duration"] != len(cue_keys)*gate["cueSeconds"]:
        raise ValueError("Unexpected clip duration")
    reads = trace[1:]
    if not reads:
        raise ValueError("Missing native reads")
    visible = {key: [] for key in gate["heldOut"]}
    cue_for_capture = {}
    samples = []
    previous_id = None
    sizes = set()
    for read in reads:
        index = bisect.bisect_right(utc, read["utcMs"]) - 1
        if index < 0 or read["utcMs"] >= playback["endUtc"]:
            continue
        key = cue_keys[int(frames[index]["media"] // gate["cueSeconds"])]
        if key not in visible:
            continue
        if previous_id is not None and read["id"] != previous_id+1:
            problems.append("Missing capture")
        previous_id = read["id"]
        if not read["visible"]:
            problems.append("Fixture markers obscured")
        sizes.add((read["width"],read["height"]))
        cue_for_capture[read["id"]] = key
        visible[key].append(unicodedata.normalize("NFC", read["text"]))
        if not math.isfinite(read["ms"]) or read["ms"] < 0:
            raise ValueError("Invalid native elapsed time")
        samples.append(read["ms"])
    correct = set()
    for event in playback["events"]:
        key = cue_for_capture.get(event["captureId"])
        if key and event["displayState"] == "translated" and event["translated"].strip():
            if unicodedata.normalize("NFC", event["original"]) == unicodedata.normalize("NFC",truth[key]):
                correct.add(key)
    cues = {}
    for key, values in visible.items():
        reference = unicodedata.normalize("NFC", truth[key])
        observations = values or [""]
        cues[key] = dict(reads=len(values), edits=sum(distance(reference,s) for s in observations),
                         characters=len(reference)*len(observations), exact=observations.count(reference),
                         scored=len(observations), distinct=len(set(observations)), overlay=key in correct)
    if not samples:
        raise ValueError("No held-out captures")
    return dict(cues=cues, initMs=trace[0]["initMs"], firstReadMs=next(r["ms"] for r in reads if r["visible"]), samples=samples,
                dimensions=sorted(sizes), loadMs=[x.get("ms") for x in playback["translations"]],
                problems=sorted(set(problems)))


def combine(legs):
    cues = [cue for leg in legs for cue in leg["cues"].values()]
    samples = [ms for leg in legs for ms in leg.pop("samples")]
    return dict(timing=timings(samples), cer=sum(c["edits"] for c in cues)/sum(c["characters"] for c in cues),
                exactRate=sum(c["exact"] for c in cues)/sum(c["scored"] for c in cues),
                medianDistinct=statistics.median(c["distinct"] for c in cues),
                overlay=sum(c["overlay"] for c in cues), opportunities=len(cues), legs=legs)


def failures(base, trial, gate):
    t, b = trial["timing"], base["timing"]
    checks = {
        "CER": trial["cer"] <= gate["maxCer"],
        "exact": trial["exactRate"] >= gate["minExact"],
        "distinct": trial["medianDistinct"] <= gate["maxMedianDistinct"],
        "overlay": base["overlay"] - trial["overlay"] <= gate["maxCorrectCueLoss"],
        "median": t["medianMs"] <= b["medianMs"]+max(gate["medianSlackMs"], b["medianMs"]*gate["medianSlackFraction"]),
        "p95": t["p95Ms"] <= b["p95Ms"]+max(gate["p95SlackMs"], b["p95Ms"]*gate["p95SlackFraction"]),
        "over250": t["over250Rate"] <= b["over250Rate"]+gate["over250SlackFraction"],
    }
    return [name for name, passed in checks.items() if not passed]
