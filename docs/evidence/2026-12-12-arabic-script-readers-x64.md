# Arabic-script subtitle recognition on Windows x64

Keep Arabic, Persian, Uyghur and Urdu as translation targets only. The Arabic pack read more of the text than the embedded reader but failed the exact-line requirement in all four languages. On settled frames, exact matches were 39.37% for Arabic, 10.70% for Persian, 17.35% for Uyghur and 0.85% for Urdu. Even the highest upper confidence bound was below 70%. Arabic had a 4.37% character error estimate, but that alone does not establish reliable whole lines. No reader was added to the registry.

## What we measured

The [round two gate](../../evals/ocr-readers/README.md#preregistered-second-round) requires an upper 95% character error bound of at most 5% and a lower 95% exact-line bound of at least 70% on settled text. The timing, stability and correct overlay limits apply independently. Each language has four clips of ten distinct lines. Each clip ran with the embedded baseline, the Arabic pack twice, then the baseline again. Both repeats stayed together when resampling lines within clips. The rule and corpus predate this run.

The 16 accepted comparisons comprise 64 complete native playbacks, 640 fixed translation requests and 5,534 scored reads (3,696 settled and 1,838 transitional). We discarded 27 complete comparison attempts and used no reads from them. Each accepted comparison has three clear preflight samples and zero recorded load violations. Sampling can miss short bursts between checks.

Windows 11 x64 build 26300, Intel Core Ultra 7 255HX, CPU translation. Evaluation app and runner from `1b278e2`, app SHA-256 `898273e7cfc79043859ee710e42962567b888fc14869df30f311f0159525a26e`. Pinned Core 0.3.2 SHA-256 `0869e277d359e06248de70b9fce4c7e7473ae16ae07f74d84780224c9f16d014`. Results cover only these synthetic subtitles and this machine. ARM64 and real footage require separate verification.

[Fixture hashes](2026-12-12-arabic-script-readers-x64.sha256) · [Per-line counts, timing and load audits](2026-12-12-arabic-script-readers-x64.jsonl.gz)

## Admission on x64

Each accuracy cell gives the percentage and its 95% line-bootstrap interval. The decision uses the full-precision bounds. Overlay counts cover both repeats and both phases.

| Tag | Role | Reader | Settled CER % [95% CI] | Settled exact % [95% CI] | Median distinct | Correct overlay | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| ar | baseline | embedded | 99.79 [99.48, 100.00] | 0.00 [0.00, 0.00] | 1 | 0/80 | reference |
| ar | candidate | pack:arabic | 4.37 [3.26, 5.52] | 39.37 [25.49, 53.52] | 1 | 32/80 | fail |
| fa | baseline | embedded | 99.72 [99.38, 99.97] | 0.00 [0.00, 0.00] | 1 | 0/80 | reference |
| fa | candidate | pack:arabic | 14.64 [12.47, 16.80] | 10.70 [3.04, 20.13] | 1 | 9/80 | fail |
| ug | baseline | embedded | 99.77 [99.53, 99.96] | 0.00 [0.00, 0.00] | 1 | 0/80 | reference |
| ug | candidate | pack:arabic | 23.62 [18.80, 28.54] | 17.35 [8.49, 26.67] | 2 | 16/80 | fail |
| ur | baseline | embedded | 99.84 [99.49, 100.00] | 0.00 [0.00, 0.00] | 1 | 0/80 | reference |
| ur | candidate | pack:arabic | 32.04 [27.51, 36.40] | 0.85 [0.00, 2.60] | 2 | 2/80 | fail |

## Baseline repeatability

B1 and B2 pool the first and second baseline sessions across all four clips. Differences are B2 minus B1 in percentage points. Variance uses the two observations in squared percentage points. Korean shows the two standalone pack repeats because its Windows baseline is unavailable.

| Tag | Baseline | CER B1 % | CER B2 % | CER Δ | CER variance | Exact B1 % | Exact B2 % | Exact Δ | Exact variance |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ar | embedded | 99.807 | 99.783 | -0.023 | 0.000273031 | 0.000 | 0.000 | +0.000 | 0 |
| fa | embedded | 99.701 | 99.731 | +0.030 | 0.000440756 | 0.000 | 0.000 | +0.000 | 0 |
| ug | embedded | 99.773 | 99.774 | +0.001 | 1.83499e-07 | 0.000 | 0.000 | +0.000 | 0 |
| ur | embedded | 99.845 | 99.825 | -0.019 | 0.000189237 | 0.000 | 0.000 | +0.000 | 0 |

## Settled and transitional reads

| Tag | Role | Reader | Settled reads | Settled CER % | Settled exact % | Transitional reads | Transitional CER % [95% CI] | Transitional exact % [95% CI] |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ar | baseline | embedded | 456 | 99.79 | 0.00 | 231 | 99.60 [99.24, 99.89] | 0.00 [0.00, 0.00] |
| ar | candidate | pack:arabic | 447 | 4.37 | 39.37 | 222 | 24.05 [20.48, 27.74] | 27.93 [18.83, 37.50] |
| fa | baseline | embedded | 461 | 99.72 | 0.00 | 232 | 99.78 [99.56, 99.95] | 0.00 [0.00, 0.00] |
| fa | candidate | pack:arabic | 458 | 14.64 | 10.70 | 225 | 33.65 [29.72, 37.49] | 8.44 [2.23, 15.79] |
| ug | baseline | embedded | 468 | 99.77 | 0.00 | 229 | 99.92 [99.78, 100.00] | 0.00 [0.00, 0.00] |
| ug | candidate | pack:arabic | 461 | 23.62 | 17.35 | 228 | 41.77 [38.17, 45.49] | 7.02 [2.95, 11.31] |
| ur | baseline | embedded | 477 | 99.84 | 0.00 | 236 | 99.78 [99.40, 100.00] | 0.00 [0.00, 0.00] |
| ur | candidate | pack:arabic | 468 | 32.04 | 0.85 | 235 | 45.56 [41.96, 49.19] | 1.70 [0.00, 4.22] |

## Whole-path timing

| Tag | Role | Reader | Reads | Cold init ms | First read ms | Median ms | p95 ms | Max ms | Over 250 ms % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ar | baseline | embedded | 687 | 30.9 | 97.2 | 102.2 | 115.4 | 129.1 | 0.00 |
| ar | candidate | pack:arabic | 669 | 51.2 | 102.8 | 96.5 | 119.2 | 133.6 | 0.00 |
| fa | baseline | embedded | 693 | 31.0 | 87.7 | 100.1 | 115.9 | 122.8 | 0.00 |
| fa | candidate | pack:arabic | 683 | 50.7 | 92.5 | 92.9 | 117.8 | 136.1 | 0.00 |
| ug | baseline | embedded | 697 | 30.2 | 87.2 | 96.8 | 115.0 | 176.8 | 0.00 |
| ug | candidate | pack:arabic | 689 | 52.0 | 91.7 | 88.6 | 120.3 | 212.1 | 0.00 |
| ur | baseline | embedded | 713 | 30.7 | 96.2 | 97.9 | 113.2 | 123.7 | 0.00 |
| ur | candidate | pack:arabic | 703 | 51.8 | 94.3 | 84.9 | 115.3 | 126.5 | 0.00 |

## Quiet-host checks and discarded comparisons

Every accepted comparison had three clear preflight samples and zero observed violations. The peak is the highest individual sample in logical cores. A single peak can exceed one core under the two-consecutive-sample rule.

| Tag | Candidate | Preflight samples | Live samples | Peak foreign cores | Discarded attempts | Discard reasons |
| --- | --- | --- | --- | --- | --- | --- |
| ar | pack:arabic | 12 | 196 | 1.57 | 13 | other-heavy-cpu |
| fa | pack:arabic | 12 | 196 | 1.42 | 7 | other-heavy-cpu |
| ug | pack:arabic | 12 | 196 | 1.31 | 2 | other-heavy-cpu |
| ur | pack:arabic | 12 | 196 | 1.29 | 5 | other-heavy-cpu |

### Replayed clip comparisons

| Tag | Candidate | Clip | Rejected attempt | Reason and affected samples or incomplete sessions |
| --- | --- | --- | --- | --- |
| ar | pack:arabic | 1 | attempt-001 | other-heavy-cpu (1) |
| ar | pack:arabic | 1 | attempt-002 | other-heavy-cpu (4) |
| ar | pack:arabic | 1 | attempt-003 | other-heavy-cpu (1) |
| ar | pack:arabic | 1 | attempt-004 | other-heavy-cpu (1) |
| ar | pack:arabic | 1 | attempt-005 | other-heavy-cpu (1) |
| ar | pack:arabic | 1 | attempt-006 | other-heavy-cpu (1) |
| ar | pack:arabic | 2 | attempt-001 | other-heavy-cpu (2) |
| ar | pack:arabic | 2 | attempt-002 | other-heavy-cpu (11) |
| ar | pack:arabic | 3 | attempt-001 | other-heavy-cpu (2) |
| ar | pack:arabic | 3 | attempt-002 | other-heavy-cpu (2) |
| ar | pack:arabic | 4 | attempt-001 | other-heavy-cpu (3) |
| ar | pack:arabic | 4 | attempt-002 | other-heavy-cpu (1) |
| ar | pack:arabic | 4 | attempt-003 | other-heavy-cpu (1) |
| fa | pack:arabic | 1 | attempt-001 | other-heavy-cpu (2) |
| fa | pack:arabic | 2 | attempt-001 | other-heavy-cpu (1) |
| fa | pack:arabic | 2 | attempt-002 | other-heavy-cpu (2) |
| fa | pack:arabic | 2 | attempt-003 | other-heavy-cpu (4) |
| fa | pack:arabic | 4 | attempt-001 | other-heavy-cpu (2) |
| fa | pack:arabic | 4 | attempt-002 | other-heavy-cpu (3) |
| fa | pack:arabic | 4 | attempt-003 | other-heavy-cpu (4) |
| ug | pack:arabic | 1 | attempt-001 | other-heavy-cpu (1) |
| ug | pack:arabic | 1 | attempt-002 | other-heavy-cpu (2) |
| ur | pack:arabic | 2 | attempt-001 | other-heavy-cpu (2) |
| ur | pack:arabic | 2 | attempt-002 | other-heavy-cpu (4) |
| ur | pack:arabic | 4 | attempt-001 | other-heavy-cpu (8) |
| ur | pack:arabic | 4 | attempt-002 | other-heavy-cpu (2) |
| ur | pack:arabic | 4 | attempt-003 | other-heavy-cpu (1) |
