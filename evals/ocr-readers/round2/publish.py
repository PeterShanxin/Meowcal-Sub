"""Write admission, repeatability, phase and Latin error tables from scored counts."""
import argparse
import json
from pathlib import Path
import statistics


def table(columns, rows):
    def line(cells):
        return "| " + " | ".join(map(str, cells))+" |"
    return "\n".join([line(columns), line(["---"]*len(columns)), *(line(row) for row in rows)])


def estimate(group, name):
    low, high = group[{"cer":"cerCI","exactRate":"exactCI"}[name]]
    return f"{100*group[name]:.2f} [{100*low:.2f}, {100*high:.2f}]"


def evidence(data):
    results = data["results"]
    parts = []
    if data.get("pending"):
        parts.extend(["## Incomplete acquisition",
                      "No decision or interval is available for these pending comparisons.",
                      table(["Tag","Candidate"],data["pending"])])
    admissions, timing, variances, phases, checks = [], [], [], [], []
    latin = []
    rejected = []
    for r in results:
        tag = r["tag"]
        for role in ("baseline","candidate"):
            q = r[role+"Metrics"]
            if not q:
                admissions.append([tag, role, "Windows Korean unavailable", "—","—","—","—","—"])
                continue
            reader = r[role]
            decision = "reference" if role == "baseline" else r["decision"]
            if role == "candidate":
                decision += " ("+", ".join(r["reasons"])+")" if r["reasons"] else ""
                if not r["baseline"]:
                    decision += " (pack quality "+r["qualityDecision"]+")"
            admissions.append([tag, role, reader, estimate(q["settled"],"cer"),
                               estimate(q["settled"],"exactRate"), f"{q['medianDistinct']:g}",
                               f"{q['overlay']}/{q['opportunities']}", decision])
            t = q["timing"]
            cold = [statistics.median(c[k] for l in q["legs"] for c in l["coldByClip"]) for k in ("initMs","firstMs")]
            timing.append([tag, role, reader, t["count"], *(f"{v:.1f}" for v in
                           (*cold,t["medianMs"],t["p95Ms"],t["maxMs"])), f"{100*t['over250Rate']:.2f}"])
            s, tr = q["settled"], q["transition"]
            phases.append([tag, role, reader, s["reads"], f"{s['cer']*100:.2f}", f"{s['exactRate']*100:.2f}",
                           tr["reads"], estimate(tr,"cer"), estimate(tr,"exactRate")])
        base = r["baselineMetrics"]
        repeated = base or r["candidateMetrics"]
        cells = []
        for metric in ("cer","exact"):
            v = repeated["repeat"][metric]
            cells.extend((f"{100*v['first']:.3f}", f"{100*v['second']:.3f}",
                          f"{v['deltaPP']:+.3f}", f"{v['variancePP2']:.6g}"))
        variances.append([tag,r["baseline"] or r["candidate"]+" (pack only)",*cells])
        if base:
            if r["latinBaselineAudit"]:
                rows = []
                for name in ("empty read","diacritic","spacing","letter substitution","letter deletion",
                             "letter insertion","case","punctuation","other"):
                    counts = [base["errors"][phase].get(name,0) for phase in ("settled","transition")]
                    rows.append([name, counts[0], f"{100*counts[0]/base['settled']['chars']:.2f}",
                                 counts[1], f"{100*counts[1]/base['transition']['chars']:.2f}"])
                rows.append(["All edits",base["settled"]["edits"],f"{base['settled']['cer']*100:.2f}",
                             base["transition"]["edits"],f"{base['transition']['cer']*100:.2f}"])
                pairs = ", ".join(f"{a} ({n})" for a,n in base["pairs"]["settled"]) or "none"
                latin.extend([f"### {tag}",table(["Edit type","Settled edits","Per 100 settled characters",
                                                  "Transitional edits","Per 100 transitional characters"],rows),
                              "Most frequent settled substitutions involving letters or case — "+pairs+"."])
        guards = r["blockLoad"]
        reasons = sorted({cause for a in r["discarded"] for cause in a["violations"]})
        for a in r["discarded"]:
            rejected.append([tag, r["candidate"], a["clip"], a["attempt"],
                             ", ".join(f"{k} ({n})" for k,n in sorted(a["violations"].items()))])
        checks.append([tag,r["candidate"],sum(len(g["preflight"]) for g in guards),sum(g["samples"] for g in guards),
                       f"{max(g['peakForeignCores'] for g in guards):.2f}",len(r["discarded"]),", ".join(reasons) or "—"])
    architecture = next((r["architecture"] for r in results), None)
    parts.extend(["## Admission"+(" on "+architecture if architecture else ""),
        "Each accuracy cell gives the percentage and its 95% line-bootstrap interval. The decision uses the full-precision bounds. Overlay counts cover both repeats and both phases.",
        table(["Tag","Role","Reader","Settled CER % [95% CI]","Settled exact % [95% CI]","Median distinct",
               "Correct overlay","Decision"],admissions),
        "## Baseline repeatability",
        "B1 and B2 pool the first and second baseline sessions across all four clips. Differences are B2 minus B1 in percentage points. Variance uses the two observations in squared percentage points. Korean shows the two standalone pack repeats because its Windows baseline is unavailable.",
        table(["Tag","Baseline","CER B1 %","CER B2 %","CER Δ","CER variance","Exact B1 %","Exact B2 %",
               "Exact Δ","Exact variance"],variances),
        "## Settled and transitional reads",
        table(["Tag","Role","Reader","Settled reads","Settled CER %","Settled exact %","Transitional reads",
               "Transitional CER % [95% CI]","Transitional exact % [95% CI]"],phases),
        "## Whole-path timing",
        table(["Tag","Role","Reader","Reads","Cold init ms","First read ms","Median ms","p95 ms","Max ms",
               "Over 250 ms %"],timing),
        "## Quiet-host checks and discarded comparisons",
        "Every accepted comparison had three clear preflight samples and zero observed violations. The peak is the highest individual sample in logical cores. A single peak can exceed one core under the two-consecutive-sample rule.",
        table(["Tag","Candidate","Preflight samples","Live samples","Peak foreign cores","Discarded attempts",
               "Discard reasons"],checks),
        *(["### Replayed clip comparisons", table(["Tag","Candidate","Clip","Rejected attempt",
                                                  "Reason and affected samples or incomplete sessions"],rejected)] if rejected else []),
        "## Latin embedded baseline error breakdown",
        "Counts cover both independent baseline sessions. Rates per 100 reference characters make the phases comparable. Empty reads show whole-line losses. Errors that persist in the settled columns survived the fade and boundary exclusion. These end-to-end observations include recognition and the app’s confidence filter.",
        *latin])
    return "\n\n".join(parts)+"\n"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("scores", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    args.output.write_text(evidence(json.loads(args.scores.read_text(encoding="utf-8"))), encoding="utf-8")
