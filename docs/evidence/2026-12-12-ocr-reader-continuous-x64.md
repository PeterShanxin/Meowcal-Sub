# Forty-line continuous playback on Windows x64

Two comparisons completed cleanly using the preregistered continuous playback of four clips. Filipino embedded passed with 0.13% settled character error (95% interval 0.00%–0.35%) and 97.05% exact reads (91.95%–100%). Both roles delivered 76 of 80 correct overlay cues. The Korean pack had 21.33% settled character error (19.56%–23.19%) and 0.00% exact (0.00%–0.00%). Its paired decision needs the Windows Korean OCR capability installed by the owner (elevated `Add-WindowsCapability -Online -Name 'Language.OCR~~~ko-KR~0.0.1.0'`).

The rule was fixed in `9520ff0` and all forty new lines per language in `84a9310`. The optimized x64 app was built from `cbe73d435bd57a278f1298b97ecad5f9895da004` and used pinned Core 0.3.0. The fixture player and independent waiting sessions were staged before OCR initialization. The operating system, CPU, graphics drivers, display, model hashes and CPU profile match the [x64 environment](2026-12-11-ocr-readers-x64.md#build-and-method). Each of two independent runs per reader played four authored clips at normal speed. OCR used two threads and a 960 × 96 native strip with real translation and forty fixed translation requests. The tables include sample counts, cold times, median, p95 and maximum. The load guard rejected eight Czech attempts and one English attempt. Neither language supplied measurements for this report.

All generated footage and dialogue use the repository's AGPLv3 license. Only installed Windows fonts were used. The [per-cue data](2026-12-12-ocr-reader-continuous-x64.jsonl.gz) contain build and media hashes, accuracy counts, load checks and timings. This continuous campaign is separate from the [prospectively specified per-clip comparisons](../../evals/ocr-readers/README.md#preregistered-second-round). Its reads are excluded from the per-clip results. ARM64, the Korean Windows baseline and GPU translation remain unverified.

## Admission on x64

Each accuracy cell gives the percentage and its 95% line-bootstrap interval. The decision uses the full-precision bounds. Overlay counts cover both repeats and both phases.

| Tag | Role | Reader | Settled CER % [95% CI] | Settled exact % [95% CI] | Median distinct | Correct overlay | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| fil | baseline | embedded | 0.13 [0.00, 0.35] | 97.09 [92.05, 100.00] | 1 | 76/80 | reference |
| fil | candidate | embedded | 0.13 [0.00, 0.35] | 97.05 [91.95, 100.00] | 1 | 76/80 | pass |
| ko | baseline | Windows Korean unavailable | — | — | — | — | — |
| ko | candidate | pack:korean | 21.33 [19.56, 23.19] | 0.00 [0.00, 0.00] | 1 | 0/80 | baseline pending (pack quality fail) |

## Baseline repeatability

B1 and B2 are fresh sessions with the same baseline. Differences are B2 minus B1 in percentage points. Variance uses the two observations in squared percentage points.

| Tag | Baseline | CER B1 % | CER B2 % | CER Δ | CER variance | Exact B1 % | Exact B2 % | Exact Δ | Exact variance |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fil | embedded | 0.13 | 0.13 | -0.00 | 0.000 | 97.07 | 97.11 | +0.04 | 0.001 |

## Settled and transitional reads

| Tag | Role | Reader | Settled reads | Settled CER % | Settled exact % | Transitional reads | Transitional CER % [95% CI] | Transitional exact % [95% CI] |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fil | baseline | embedded | 481 | 0.13 | 97.09 | 235 | 18.41 [15.91, 20.76] | 72.34 [67.86, 76.45] |
| fil | candidate | embedded | 475 | 0.13 | 97.05 | 239 | 20.10 [17.57, 22.70] | 71.55 [67.10, 75.44] |
| ko | candidate | pack:korean | 477 | 21.33 | 0.00 | 236 | 40.64 [38.16, 42.90] | 0.00 [0.00, 0.00] |

## Whole-path timing

| Tag | Role | Reader | Reads | Cold init ms | First read ms | Median ms | p95 ms | Max ms | Over 250 ms % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| fil | baseline | embedded | 716 | 30.3 | 90.9 | 96.2 | 110.6 | 126.4 | 0.00 |
| fil | candidate | embedded | 714 | 29.0 | 85.6 | 97.2 | 110.3 | 123.3 | 0.00 |
| ko | candidate | pack:korean | 713 | 70.7 | 89.2 | 95.5 | 110.7 | 123.1 | 0.00 |

## Quiet-host checks and discarded comparisons

Every accepted comparison had three clear preflight samples and zero observed violations. The peak is the highest individual sample in logical cores. A single peak can exceed one core under the two-consecutive-sample rule.

| Tag | Candidate | Preflight samples | Live samples | Peak foreign cores | Discarded attempts | Discard reasons |
| --- | --- | --- | --- | --- | --- | --- |
| fil | embedded | 3 | 168 | 1.23 | 0 | — |
| ko | pack:korean | 3 | 84 | 1.50 | 0 | — |

## Latin embedded baseline error breakdown

Counts cover both independent baseline sessions. Rates per 100 reference characters make the phases comparable. Empty reads show whole-line losses. Errors that persist in the settled columns survived the fade and boundary exclusion. These end-to-end observations include recognition and the app’s confidence filter.

### fil

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 0 | 0.00 | 3 | 0.06 |
| spacing | 0 | 0.00 | 106 | 2.00 |
| letter substitution | 12 | 0.11 | 510 | 9.63 |
| letter deletion | 0 | 0.00 | 159 | 3.00 |
| letter insertion | 0 | 0.00 | 157 | 2.96 |
| case | 0 | 0.00 | 5 | 0.09 |
| punctuation | 2 | 0.02 | 35 | 0.66 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 14 | 0.13 | 975 | 18.41 |

Most frequent settled substitutions involving letters or case — I→l (12).

## Rejected continuous comparisons

Each attempt passed its admission preflight. The live check later disqualified the entire attempt. Counts below are sampling intervals in which the class was seen.

| Language | Attempt | Live samples | Peak foreign cores | Why the comparison was discarded |
|---|---|---:|---:|---|
| cs | attempt-001 | 129 | 1.91 | other-heavy-cpu (6), build-or-encode (4) |
| cs | attempt-002 | 126 | 2.40 | other-heavy-cpu (39), build-or-encode (20) |
| cs | attempt-003 | 34 | 1.51 | other-heavy-cpu (2) |
| cs | attempt-004 | 47 | 1.83 | other-heavy-cpu (1) |
| cs | attempt-005 | 47 | 1.55 | other-heavy-cpu (1) |
| cs | attempt-006 | 90 | 1.56 | other-heavy-cpu (1) |
| cs | attempt-007 | 42 | 1.19 | other-heavy-cpu (1) |
| cs | attempt-008 | 42 | 1.86 | other-heavy-cpu (10) |
| en | attempt-001 | 43 | 1.30 | other-heavy-cpu (1) |
