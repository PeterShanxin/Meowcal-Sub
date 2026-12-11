# Forty-line subtitle reader gate on Windows x64

**Acquisition in progress.** 8 of 23 language/reader pairs have completed all four clean clip comparisons. The pending pairs below have no per-clip admission decision. The [earlier continuous controls](2026-12-12-ocr-reader-continuous-x64.md) are reported separately.

The numeric thresholds remain those of `ac1638a`. Commit `9520ff0` fixed the settled accuracy bounds and `84a9310` reserved forty distinct lines per language. Commit `a7be735` fixed the four-leg clip comparison before this campaign. The [acquisition and analysis guide](../../evals/ocr-readers/round2/README.md) explains the four authored scenes, fade frames, edit categories and Windows load checks. Each candidate needs an upper 95% CER bound of at most 5%, a lower 95% exact bound of at least 70% and all the existing timing, stability and overlay limits. The two independent baseline positions each cover forty lines. The interval resamples the forty authored line IDs across four fixed clips, keeping both sessions and every read of each line together.

Native checkout release app `cbe73d435bd57a278f1298b97ecad5f9895da004`, executable SHA-256 `a517cb6cbdc66292109fa0fef938baa4f3d25c55df1338359b4fbf4fbbd20874`. Pinned Core 0.3.0 SHA-256 `9a2467189142d04a94c778023f133d9ab4e99b1a55480dd8b7bff9339b598078`. The acquisition implementation was committed at `465692d`. The same Windows x64 host, graphics drivers, display, isolated CPU translation profile and model were used as in the [environment record](2026-12-11-ocr-readers-x64.md#build-and-method). Each fresh OCR session has a two-second practice cue and ten two-second held-out cues with real native capture and translation. All recorded clip blocks passed the preflight, continuous CPU and process checks. Whole-cue overlay receipts, cold reader times, p50, p95, maxima and per-phase counts follow. Each session has ten fixed translation requests plus its subtitle workload.

The [per-cue data](2026-12-12-ocr-reader-intervals-x64.jsonl.gz) and [fixture hashes](2026-12-12-ocr-reader-intervals-x64.sha256) contain the reproducible counts and media identity. All dialogue and footage were generated for this project under AGPLv3. Fonts were rasterized from the licensed Windows installation. ARM64, GPU translation and the clean Windows capability inventory remain unverified. Korean needs the Windows Korean OCR capability installed by the owner (elevated `Add-WindowsCapability -Online -Name 'Language.OCR~~~ko-KR~0.0.1.0'`). The registry is unchanged.

## Incomplete acquisition

No decision or interval is available for these pending comparisons.

| Tag | Candidate |
| --- | --- |
| fil | embedded |
| hi | pack:devanagari |
| id | embedded |
| nl | embedded |
| pl | embedded |
| pt | embedded |
| ru | pack:eslav |
| ta | pack:ta |
| te | pack:te |
| th | pack:th |
| tr | embedded |
| uk | pack:eslav |
| vi | embedded |
| yue | embedded |
| zh-Hans | windows:zh-Hans-CN |

## Admission on x64

Each accuracy cell gives the percentage and its 95% line-bootstrap interval. The decision uses the full-precision bounds. Overlay counts cover both repeats and both phases.

| Tag | Role | Reader | Settled CER % [95% CI] | Settled exact % [95% CI] | Median distinct | Correct overlay | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| cs | baseline | embedded | 0.21 [0.00, 0.55] | 95.88 [89.39, 100.00] | 1 | 76/80 | reference |
| cs | candidate | embedded | 0.21 [0.00, 0.57] | 95.89 [89.18, 100.00] | 1 | 76/80 | pass |
| en | baseline | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | reference |
| en | candidate | windows:en-US | 0.24 [0.01, 0.56] | 97.33 [93.26, 99.87] | 1 | 76/80 | fail (overlay) |
| it | baseline | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | reference |
| it | candidate | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | pass |
| kk | baseline | embedded | 94.95 [94.58, 95.26] | 0.00 [0.00, 0.00] | 1 | 0/80 | reference |
| kk | candidate | pack:cyrillic | 0.37 [0.00, 0.84] | 92.47 [82.64, 100.00] | 1 | 74/80 | pass |
| ko | baseline | Windows Korean unavailable | — | — | — | — | — |
| ko | candidate | pack:korean | 21.25 [19.48, 23.11] | 0.00 [0.00, 0.00] | 1 | 0/80 | baseline pending (pack quality fail) |
| mn | baseline | embedded | 95.37 [95.20, 95.54] | 0.00 [0.00, 0.00] | 1 | 0/80 | reference |
| mn | candidate | pack:cyrillic | 0.20 [0.00, 0.60] | 97.44 [92.31, 100.00] | 1 | 78/80 | pass |
| mr | baseline | embedded | 93.94 [92.08, 95.72] | 0.00 [0.00, 0.00] | 2 | 0/80 | reference |
| mr | candidate | pack:devanagari | 3.30 [1.84, 4.94] | 66.53 [53.55, 78.82] | 1 | 54/80 | inconclusive |
| ms | baseline | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | reference |
| ms | candidate | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | pass |

## Baseline repeatability

B1 and B2 pool the first and second baseline sessions across all four clips. Differences are B2 minus B1 in percentage points. Variance uses the two observations in squared percentage points. Korean shows the two standalone pack repeats because its Windows baseline is unavailable.

| Tag | Baseline | CER B1 % | CER B2 % | CER Δ | CER variance | Exact B1 % | Exact B2 % | Exact Δ | Exact variance |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cs | embedded | 0.213 | 0.215 | +0.002 | 2.22835e-06 | 95.902 | 95.868 | -0.034 | 0.000573614 |
| en | embedded | 0.000 | 0.000 | +0.000 | 0 | 100.000 | 100.000 | +0.000 | 0 |
| it | embedded | 0.000 | 0.000 | +0.000 | 0 | 100.000 | 100.000 | +0.000 | 0 |
| kk | embedded | 94.957 | 94.950 | -0.008 | 2.87629e-05 | 0.000 | 0.000 | +0.000 | 0 |
| ko | pack:korean (pack only) | 21.162 | 21.348 | +0.186 | 0.0172119 | 0.000 | 0.000 | +0.000 | 0 |
| mn | embedded | 95.372 | 95.369 | -0.003 | 4.62473e-06 | 0.000 | 0.000 | +0.000 | 0 |
| mr | embedded | 93.957 | 93.929 | -0.028 | 0.000399251 | 0.000 | 0.000 | +0.000 | 0 |
| ms | embedded | 0.000 | 0.000 | +0.000 | 0 | 100.000 | 100.000 | +0.000 | 0 |

## Settled and transitional reads

| Tag | Role | Reader | Settled reads | Settled CER % | Settled exact % | Transitional reads | Transitional CER % [95% CI] | Transitional exact % [95% CI] |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cs | baseline | embedded | 486 | 0.21 | 95.88 | 242 | 23.81 [20.37, 27.30] | 69.42 [63.27, 74.48] |
| cs | candidate | embedded | 487 | 0.21 | 95.89 | 238 | 22.45 [20.06, 24.82] | 71.01 [66.12, 75.00] |
| en | baseline | embedded | 492 | 0.00 | 100.00 | 240 | 19.66 [17.69, 21.69] | 75.83 [73.14, 78.37] |
| en | candidate | windows:en-US | 750 | 0.24 | 97.33 | 376 | 32.24 [29.06, 35.42] | 48.67 [43.12, 53.37] |
| it | baseline | embedded | 485 | 0.00 | 100.00 | 241 | 15.41 [12.32, 18.48] | 79.25 [75.10, 83.34] |
| it | candidate | embedded | 490 | 0.00 | 100.00 | 240 | 15.33 [12.62, 17.94] | 81.25 [77.87, 84.84] |
| kk | baseline | embedded | 478 | 94.95 | 0.00 | 236 | 95.60 [95.15, 96.01] | 0.00 [0.00, 0.00] |
| kk | candidate | pack:cyrillic | 478 | 0.37 | 92.47 | 235 | 19.43 [16.41, 22.31] | 68.94 [63.20, 73.82] |
| ko | candidate | pack:korean | 473 | 21.25 | 0.00 | 230 | 41.77 [39.41, 43.87] | 0.00 [0.00, 0.00] |
| mn | baseline | embedded | 481 | 95.37 | 0.00 | 232 | 95.57 [95.31, 95.83] | 0.00 [0.00, 0.00] |
| mn | candidate | pack:cyrillic | 469 | 0.20 | 97.44 | 228 | 15.47 [11.98, 18.65] | 81.14 [76.86, 85.58] |
| mr | baseline | embedded | 493 | 93.94 | 0.00 | 243 | 95.08 [93.76, 96.26] | 0.00 [0.00, 0.00] |
| mr | candidate | pack:devanagari | 490 | 3.30 | 66.53 | 239 | 19.78 [16.58, 22.87] | 47.70 [37.72, 57.63] |
| ms | baseline | embedded | 481 | 0.00 | 100.00 | 234 | 15.66 [12.91, 18.23] | 79.06 [75.65, 82.55] |
| ms | candidate | embedded | 478 | 0.00 | 100.00 | 240 | 16.58 [13.72, 19.28] | 79.58 [76.57, 82.98] |

## Whole-path timing

| Tag | Role | Reader | Reads | Cold init ms | First read ms | Median ms | p95 ms | Max ms | Over 250 ms % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cs | baseline | embedded | 728 | 29.4 | 87.8 | 94.6 | 107.3 | 116.5 | 0.00 |
| cs | candidate | embedded | 725 | 29.5 | 87.8 | 93.6 | 107.7 | 122.2 | 0.00 |
| en | baseline | embedded | 732 | 30.2 | 88.4 | 94.4 | 106.8 | 118.5 | 0.00 |
| en | candidate | windows:en-US | 1126 | 1.0 | 22.6 | 10.3 | 14.6 | 20.2 | 0.00 |
| it | baseline | embedded | 726 | 29.9 | 91.3 | 95.0 | 108.2 | 118.9 | 0.00 |
| it | candidate | embedded | 730 | 28.6 | 87.3 | 94.1 | 108.1 | 119.4 | 0.00 |
| kk | baseline | embedded | 714 | 29.2 | 84.0 | 97.9 | 110.8 | 122.4 | 0.00 |
| kk | candidate | pack:cyrillic | 713 | 51.2 | 90.7 | 93.1 | 111.5 | 130.8 | 0.00 |
| ko | candidate | pack:korean | 703 | 62.1 | 86.0 | 96.6 | 111.3 | 127.1 | 0.00 |
| mn | baseline | embedded | 713 | 29.3 | 91.8 | 99.5 | 110.6 | 120.1 | 0.00 |
| mn | candidate | pack:cyrillic | 697 | 52.0 | 89.5 | 90.8 | 113.7 | 127.0 | 0.00 |
| mr | baseline | embedded | 736 | 30.5 | 88.4 | 94.0 | 106.2 | 116.3 | 0.00 |
| mr | candidate | pack:devanagari | 729 | 50.8 | 87.2 | 86.2 | 107.7 | 117.6 | 0.00 |
| ms | baseline | embedded | 715 | 30.0 | 90.3 | 97.1 | 110.5 | 124.4 | 0.00 |
| ms | candidate | embedded | 718 | 28.6 | 85.6 | 95.3 | 109.6 | 115.4 | 0.00 |

## Quiet-host checks and discarded comparisons

Every accepted comparison had three clear preflight samples and zero observed violations. The peak is the highest individual sample in logical cores. A single peak can exceed one core under the two-consecutive-sample rule.

| Tag | Candidate | Preflight samples | Live samples | Peak foreign cores | Discarded attempts | Discard reasons |
| --- | --- | --- | --- | --- | --- | --- |
| cs | embedded | 12 | 196 | 1.26 | 0 | — |
| en | windows:en-US | 12 | 196 | 1.25 | 0 | — |
| it | embedded | 12 | 196 | 1.30 | 0 | — |
| kk | pack:cyrillic | 12 | 196 | 1.17 | 0 | — |
| ko | pack:korean | 12 | 100 | 1.07 | 0 | — |
| mn | pack:cyrillic | 12 | 196 | 1.25 | 0 | — |
| mr | pack:devanagari | 12 | 196 | 1.12 | 0 | — |
| ms | embedded | 12 | 196 | 1.27 | 0 | — |

## Latin embedded baseline error breakdown

Counts cover both independent baseline sessions. Rates per 100 reference characters make the phases comparable. Empty reads show whole-line losses. Errors that persist in the settled columns survived the fade and boundary exclusion. These end-to-end observations include recognition and the app’s confidence filter.

### cs

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 12 | 0.13 | 14 | 0.30 |
| spacing | 0 | 0.00 | 130 | 2.80 |
| letter substitution | 0 | 0.00 | 671 | 14.47 |
| letter deletion | 0 | 0.00 | 135 | 2.91 |
| letter insertion | 0 | 0.00 | 111 | 2.39 |
| case | 0 | 0.00 | 4 | 0.09 |
| punctuation | 8 | 0.09 | 39 | 0.84 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 20 | 0.21 | 1104 | 23.81 |

Most frequent settled substitutions involving letters or case — ů→ü (12).

### en

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 0 | 0.00 | 0 | 0.00 |
| spacing | 0 | 0.00 | 138 | 2.86 |
| letter substitution | 0 | 0.00 | 587 | 12.16 |
| letter deletion | 0 | 0.00 | 107 | 2.22 |
| letter insertion | 0 | 0.00 | 74 | 1.53 |
| case | 0 | 0.00 | 1 | 0.02 |
| punctuation | 0 | 0.00 | 42 | 0.87 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 0 | 0.00 | 949 | 19.66 |

Most frequent settled substitutions involving letters or case — none.

### it

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 0 | 0.00 | 0 | 0.00 |
| spacing | 0 | 0.00 | 115 | 2.28 |
| letter substitution | 0 | 0.00 | 432 | 8.55 |
| letter deletion | 0 | 0.00 | 116 | 2.30 |
| letter insertion | 0 | 0.00 | 81 | 1.60 |
| case | 0 | 0.00 | 0 | 0.00 |
| punctuation | 0 | 0.00 | 35 | 0.69 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 0 | 0.00 | 779 | 15.41 |

Most frequent settled substitutions involving letters or case — none.

### ms

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 0 | 0.00 | 0 | 0.00 |
| spacing | 0 | 0.00 | 84 | 1.69 |
| letter substitution | 0 | 0.00 | 482 | 9.70 |
| letter deletion | 0 | 0.00 | 98 | 1.97 |
| letter insertion | 0 | 0.00 | 79 | 1.59 |
| case | 0 | 0.00 | 0 | 0.00 |
| punctuation | 0 | 0.00 | 35 | 0.70 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 0 | 0.00 | 778 | 15.66 |

Most frequent settled substitutions involving letters or case — none.
