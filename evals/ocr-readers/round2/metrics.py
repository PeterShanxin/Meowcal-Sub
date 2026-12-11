"""Compute confidence intervals by resampling authored lines inside their clip."""
import math
import random
import statistics


def draws(amendment):
    rng = random.Random(amendment["bootstrapSeed"])
    clips, n = amendment["clips"], amendment["linesPerClip"]
    return [tuple(clip*n+rng.randrange(n) for clip in range(clips) for _ in range(n))
            for _ in range(amendment["bootstrapReplicates"])]


def percentile(ordered, p):
    index = (len(ordered)-1)*p
    lower = math.floor(index)
    return ordered[lower] + (index-lower)*(ordered[math.ceil(index)]-ordered[lower])


def interval(values, confidence):
    ordered = sorted(values)
    tail = (1-confidence)/2
    return [percentile(ordered, tail), percentile(ordered, 1-tail)]


def totals(groups):
    return {k:sum(g[k] for g in groups) for k in ("edits", "chars", "exact", "scored", "reads")}


def rates(group):
    return [group["edits"]/group["chars"], group["exact"]/group["scored"]]


def quality(legs, phase, samples, confidence):
    lines = [totals([leg["cues"][key][phase] for leg in legs]) for key in legs[0]["cues"]]
    pooled = totals(lines)
    # The same cue index always selects both sessions, including every correlated frame.
    values = [tuple(line[k] for k in ("edits", "chars", "exact", "scored")) for line in lines]
    cer, exact = [], []
    for sample in samples:
        edits = chars = hits = count = 0
        for i in sample:
            a,b,c,d = values[i]
            edits += a
            chars += b
            hits += c
            count += d
        if chars and count:
            cer.append(edits/chars)
            exact.append(hits/count)
    if len(cer) != len(samples):
        raise ValueError("Insufficient observations for interval")
    observed = rates(pooled)
    return dict(**pooled, cer=observed[0], exactRate=observed[1],
                cerCI=interval(cer, confidence), exactCI=interval(exact, confidence))


def repeat(legs):
    observations = [rates(totals([v["settled"] for v in leg["cues"].values()])) for leg in legs]
    return {metric:dict(first=a, second=b, deltaPP=(b-a)*100,
                        variancePP2=statistics.variance([a*100, b*100]))
            for metric, (a,b) in zip(("cer","exact"), zip(*observations))}


def quality_decision(q, gate):
    cer_lo, cer_hi = q["cerCI"]
    exact_lo, exact_hi = q["exactCI"]
    if cer_lo > gate["maxCer"] or exact_hi < gate["minExact"]:
        return "fail"
    if cer_hi <= gate["maxCer"] and exact_lo >= gate["minExact"]:
        return "pass"
    return "inconclusive"
