# Forty-line subtitle reader gate on Windows x64

**Acquisition in progress.** 3 of 23 language/reader pairs have completed all four clean clip comparisons. The pending pairs below have no per-clip admission decision. The [earlier continuous controls](2026-12-12-ocr-reader-continuous-x64.md) are reported separately.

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
| it | embedded |
| kk | pack:cyrillic |
| mn | pack:cyrillic |
| mr | pack:devanagari |
| ms | embedded |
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
| ko | baseline | Windows Korean unavailable | — | — | — | — | — |
| ko | candidate | pack:korean | 21.25 [19.48, 23.11] | 0.00 [0.00, 0.00] | 1 | 0/80 | baseline pending (pack quality fail) |

## Baseline repeatability

B1 and B2 are fresh sessions with the same baseline. Differences are B2 minus B1 in percentage points. Variance uses the two observations in squared percentage points.

| Tag | Baseline | CER B1 % | CER B2 % | CER Δ | CER variance | Exact B1 % | Exact B2 % | Exact Δ | Exact variance |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cs | embedded | 0.21 | 0.22 | +0.00 | 0.000 | 95.90 | 95.87 | -0.03 | 0.001 |
| en | embedded | 0.00 | 0.00 | +0.00 | 0.000 | 100.00 | 100.00 | +0.00 | 0.000 |

## Settled and transitional reads

| Tag | Role | Reader | Settled reads | Settled CER % | Settled exact % | Transitional reads | Transitional CER % [95% CI] | Transitional exact % [95% CI] |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cs | baseline | embedded | 486 | 0.21 | 95.88 | 242 | 23.81 [20.37, 27.30] | 69.42 [63.27, 74.48] |
| cs | candidate | embedded | 487 | 0.21 | 95.89 | 238 | 22.45 [20.06, 24.82] | 71.01 [66.12, 75.00] |
| en | baseline | embedded | 492 | 0.00 | 100.00 | 240 | 19.66 [17.69, 21.69] | 75.83 [73.14, 78.37] |
| en | candidate | windows:en-US | 750 | 0.24 | 97.33 | 376 | 32.24 [29.06, 35.42] | 48.67 [43.12, 53.37] |
| ko | candidate | pack:korean | 473 | 21.25 | 0.00 | 230 | 41.77 [39.41, 43.87] | 0.00 [0.00, 0.00] |

## Whole-path timing

| Tag | Role | Reader | Reads | Cold init ms | First read ms | Median ms | p95 ms | Max ms | Over 250 ms % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cs | baseline | embedded | 728 | 29.4 | 87.8 | 94.6 | 107.3 | 116.5 | 0.00 |
| cs | candidate | embedded | 725 | 29.5 | 87.8 | 93.6 | 107.7 | 122.2 | 0.00 |
| en | baseline | embedded | 732 | 30.2 | 88.4 | 94.4 | 106.8 | 118.5 | 0.00 |
| en | candidate | windows:en-US | 1126 | 1.0 | 22.6 | 10.3 | 14.6 | 20.2 | 0.00 |
| ko | candidate | pack:korean | 703 | 62.1 | 86.0 | 96.6 | 111.3 | 127.1 | 0.00 |

## Quiet-host checks and discarded comparisons

Every accepted comparison had three clear preflight samples and zero observed violations. The peak is the highest individual sample in logical cores. A single peak can exceed one core under the two-consecutive-sample rule.

| Tag | Candidate | Preflight samples | Live samples | Peak foreign cores | Discarded attempts | Discard reasons |
| --- | --- | --- | --- | --- | --- | --- |
| cs | embedded | 12 | 196 | 1.26 | 0 | — |
| en | windows:en-US | 12 | 196 | 1.25 | 0 | — |
| ko | pack:korean | 12 | 100 | 1.07 | 0 | — |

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
