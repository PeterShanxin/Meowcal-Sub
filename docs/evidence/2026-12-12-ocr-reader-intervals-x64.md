# Forty-line subtitle reader gate on Windows x64

Of 23 language and reader comparisons, 14 passed, 6 failed, 2 were inconclusive, and Korean is missing its Windows baseline. The passing readers were cs (embedded), fil (embedded), id (embedded), it (embedded), kk (pack:cyrillic), mn (pack:cyrillic), ms (embedded), nl (embedded), pl (embedded), pt (embedded), ru (pack:eslav), ta (pack:ta), th (pack:th), uk (pack:eslav). The inconclusive languages were mr, tr. The shared language registry was left unchanged.

The 360 accepted native playbacks yielded 33,270 scored reads, of which 22,276 were settled and 10,994 were transitional. Each phase is reported below. The largest absolute difference between the two baseline CER estimates was 0.27 percentage points (ta). The most common settled errors across Latin baselines were letter deletion (819), diacritic (248), letter substitution (26), spacing (24). See the tables for the individual languages.

Across 11 Latin-script embedded baselines, transitional CER exceeded settled CER in 11. Pooled by reference characters, CER was 1.03% during settled text and 18.21% during transitions. The phase gap measures the effect of including fades and cue changes in this harness. The settled columns isolate errors that persist through Sub 1’s confidence filter at full opacity.

## Evidence and method

The rule was committed at `9520ff0` and the corpus at `84a9310` before native acquisition. Commit `a7be735` then specified the clip as the complete four-leg comparison, before any clip-block scoring. The [amendment](../../evals/ocr-readers/README.md#preregistered-second-round) retains the numerical thresholds in `ac1638a`. A reader passes the accuracy test if its settled CER upper 95% bound is at most 5% and its exact-line lower bound is at least 70%. A wholly failing interval or a missed timing, overlay or stability limit means fail. Otherwise a crossing interval is inconclusive. The [scorer](../../evals/ocr-readers/round2/README.md) resamples ten authored line IDs inside each of four fixed clips, carrying both repeated sessions together, for 10,000 seeded replicates. The limits apply to this sample and hardware profile. The two baseline repeats estimate variance with one degree of freedom. A line set with no observed errors produces a zero-width empirical interval. Future dialogue can still produce errors.

The [superseded run](2026-12-11-ocr-readers-x64.md) pooled unchanged text and cue changes in a single accuracy estimate. In this run reference text is NFC-normalized, case- and punctuation-sensitive. Frames 4–19 of each 24-frame cue are fully displayed and settled. The six fade frames and two guard frames are transitional. For timing and overlay delivery the whole cue remains eligible. Correct overlay delivery requires an exact source with its original capture ID and a nonempty translation event. Maximum and cold latencies are in the timing tables. Each unique line is one independent sampling unit within its clip. Repeated frames are correlated.

We reran all 23 comparisons, including Marathi, Tamil, Telugu and Vietnamese, which overlapped the unrelated translation server in round 1. Before acquisition the other checkout was building and the unrelated translation server was present. Measured playbacks started after both exited. Within the clip campaign there were 8 attempts rejected for competing work or an incomplete fixed translation workload. The load table lists reasons and affected samples or sessions. A Tamil baseline session missed a fixed translation request. We discarded that clip comparison and replayed all four sessions. Checks sample the OS approximately every two seconds plus process enumeration time. Shorter bursts between samples may go unobserved.

Native x64 release evaluation app from `cbe73d435bd57a278f1298b97ecad5f9895da004`, SHA-256 `a517cb6cbdc66292109fa0fef938baa4f3d25c55df1338359b4fbf4fbbd20874`. Core 0.3.0 SHA-256 `9a2467189142d04a94c778023f133d9ab4e99b1a55480dd8b7bff9339b598078`. The original acquisition runner was committed at `c78f801`. The staged cold sessions are in `44aecac` and the four-clip acquisition and pooling are in `465692d`. Controlled apps and idle translation services were prepared ahead of a second quiet-host check. Each OCR reader started cold when its leg was permitted. All participating app processes were held until the last leg finished, with only the active session translating. This was the same Intel Core Ultra 7 255HX host, 31.3 GiB usable RAM, Windows build 26300, 2560 × 1440 desktop at 125% and Virtual Display Driver 11.30.4.434. Graphics drivers were Intel 32.0.101.8132 and NVIDIA 32.0.16.2140. PP-OCR used two threads, a 960 × 96 strip, CPU HY-MT and an initial 250 ms capture period. Every accepted clip playback completed ten fixed translation requests in addition to the real subtitle queue (3,600 fixed requests). Both installed Windows readers were tested. The [original hardware evidence](2026-12-11-ocr-readers-x64.md#build-and-method) records the translation model and server hashes.

Korean needs the Windows Korean OCR capability installed by the owner (elevated `Add-WindowsCapability -Online -Name 'Language.OCR~~~ko-KR~0.0.1.0'`). We did not install capabilities. Its pack ran in two independent sessions for each of the four ten-line clips. Standalone quality was **fail**. Only the Windows comparison remains pending. The independent [continuous campaign](2026-12-12-ocr-reader-continuous-x64.md) contains the earlier two clean forty-line controls. None of those reads enter these tables. ARM64, GPU translation, the clean-install capability inventory and different footage styles are unverified. Exact ARM64 setup is in the [native run guide](../../evals/ocr-readers/README.md#native-run-on-x64-or-arm64).

The new footage consists of four independently playable project-authored animated scenes with burned-in original dialogue per language. It uses the repository's GNU AGPLv3 license. Windows supplies the fonts. The [fixture hashes](2026-12-12-ocr-reader-intervals-x64.sha256) identify all clips. The [per-cue data](2026-12-12-ocr-reader-intervals-x64.jsonl.gz) contain reference lengths, counts, edits, timings and load audits. Source lines, recognized text, process identifiers and local paths are excluded.

## Admission on x64

Each accuracy cell gives the percentage and its 95% line-bootstrap interval. The decision uses the full-precision bounds. Overlay counts cover both repeats and both phases.

| Tag | Role | Reader | Settled CER % [95% CI] | Settled exact % [95% CI] | Median distinct | Correct overlay | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| cs | baseline | embedded | 0.21 [0.00, 0.55] | 95.88 [89.39, 100.00] | 1 | 76/80 | reference |
| cs | candidate | embedded | 0.21 [0.00, 0.57] | 95.89 [89.18, 100.00] | 1 | 76/80 | pass |
| en | baseline | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | reference |
| en | candidate | windows:en-US | 0.24 [0.01, 0.56] | 97.33 [93.26, 99.87] | 1 | 76/80 | fail (overlay) |
| fil | baseline | embedded | 0.12 [0.00, 0.34] | 97.27 [92.18, 100.00] | 1 | 78/80 | reference |
| fil | candidate | embedded | 0.12 [0.00, 0.34] | 97.27 [92.19, 100.00] | 1 | 78/80 | pass |
| hi | baseline | embedded | 98.26 [97.00, 99.30] | 0.00 [0.00, 0.00] | 1 | 0/80 | reference |
| hi | candidate | pack:devanagari | 5.87 [4.11, 7.89] | 36.76 [23.00, 51.02] | 1 | 32/80 | fail |
| id | baseline | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | reference |
| id | candidate | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | pass |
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
| nl | baseline | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | reference |
| nl | candidate | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | pass |
| pl | baseline | embedded | 0.16 [0.00, 0.43] | 96.71 [90.96, 100.00] | 1 | 76/80 | reference |
| pl | candidate | embedded | 0.15 [0.00, 0.42] | 96.88 [91.29, 100.00] | 1 | 77/80 | pass |
| pt | baseline | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | reference |
| pt | candidate | embedded | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | pass |
| ru | baseline | embedded | 94.89 [94.60, 95.21] | 0.00 [0.00, 0.00] | 1 | 0/80 | reference |
| ru | candidate | pack:eslav | 0.00 [0.00, 0.00] | 100.00 [100.00, 100.00] | 1 | 80/80 | pass |
| ta | baseline | embedded | 94.08 [92.40, 95.59] | 0.00 [0.00, 0.00] | 3 | 0/80 | reference |
| ta | candidate | pack:ta | 0.86 [0.31, 1.51] | 83.48 [71.81, 93.86] | 1 | 68/80 | pass |
| te | baseline | embedded | 96.99 [96.28, 97.65] | 0.00 [0.00, 0.00] | 2 | 0/80 | reference |
| te | candidate | pack:te | 4.46 [2.87, 6.20] | 53.30 [39.49, 66.45] | 1 | 44/80 | fail |
| th | baseline | embedded | 100.00 [100.00, 100.00] | 0.00 [0.00, 0.00] | 1 | 0/80 | reference |
| th | candidate | pack:th | 0.57 [0.14, 1.10] | 90.45 [81.63, 97.57] | 1 | 73/80 | pass |
| tr | baseline | embedded | 1.12 [0.54, 1.77] | 80.00 [68.28, 90.51] | 1 | 67/80 | reference |
| tr | candidate | embedded | 1.10 [0.53, 1.73] | 80.28 [68.70, 90.67] | 1 | 67/80 | inconclusive |
| uk | baseline | embedded | 94.55 [94.18, 94.86] | 0.00 [0.00, 0.00] | 1 | 0/80 | reference |
| uk | candidate | pack:eslav | 0.12 [0.00, 0.37] | 97.70 [93.08, 100.00] | 1 | 79/80 | pass |
| vi | baseline | embedded | 9.80 [8.21, 11.45] | 6.95 [0.00, 14.34] | 1 | 6/80 | reference |
| vi | candidate | embedded | 9.79 [8.22, 11.45] | 6.73 [0.00, 14.11] | 1 | 6/80 | fail |
| yue | baseline | embedded | 6.65 [4.66, 8.80] | 53.75 [39.84, 66.80] | 1 | 42/80 | reference |
| yue | candidate | embedded | 6.76 [4.76, 8.89] | 53.16 [39.39, 66.06] | 1 | 42/80 | fail |
| zh-Hans | baseline | embedded | 0.03 [0.00, 0.08] | 99.80 [99.39, 100.00] | 1 | 80/80 | reference |
| zh-Hans | candidate | windows:zh-Hans-CN | 22.52 [13.53, 33.02] | 52.45 [37.74, 67.20] | 1 | 40/80 | fail (overlay) |

## Baseline repeatability

B1 and B2 pool the first and second baseline sessions across all four clips. Differences are B2 minus B1 in percentage points. Variance uses the two observations in squared percentage points. Korean shows the two standalone pack repeats because its Windows baseline is unavailable.

| Tag | Baseline | CER B1 % | CER B2 % | CER Δ | CER variance | Exact B1 % | Exact B2 % | Exact Δ | Exact variance |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cs | embedded | 0.213 | 0.215 | +0.002 | 2.22835e-06 | 95.902 | 95.868 | -0.034 | 0.000573614 |
| en | embedded | 0.000 | 0.000 | +0.000 | 0 | 100.000 | 100.000 | +0.000 | 0 |
| fil | embedded | 0.131 | 0.110 | -0.021 | 0.000214761 | 97.034 | 97.500 | +0.466 | 0.108625 |
| hi | embedded | 98.305 | 98.217 | -0.089 | 0.00391694 | 0.000 | 0.000 | +0.000 | 0 |
| id | embedded | 0.000 | 0.000 | +0.000 | 0 | 100.000 | 100.000 | +0.000 | 0 |
| it | embedded | 0.000 | 0.000 | +0.000 | 0 | 100.000 | 100.000 | +0.000 | 0 |
| kk | embedded | 94.957 | 94.950 | -0.008 | 2.87629e-05 | 0.000 | 0.000 | +0.000 | 0 |
| ko | pack:korean (pack only) | 21.162 | 21.348 | +0.186 | 0.0172119 | 0.000 | 0.000 | +0.000 | 0 |
| mn | embedded | 95.372 | 95.369 | -0.003 | 4.62473e-06 | 0.000 | 0.000 | +0.000 | 0 |
| mr | embedded | 93.957 | 93.929 | -0.028 | 0.000399251 | 0.000 | 0.000 | +0.000 | 0 |
| ms | embedded | 0.000 | 0.000 | +0.000 | 0 | 100.000 | 100.000 | +0.000 | 0 |
| nl | embedded | 0.000 | 0.000 | +0.000 | 0 | 100.000 | 100.000 | +0.000 | 0 |
| pl | embedded | 0.160 | 0.158 | -0.002 | 1.15732e-06 | 96.694 | 96.721 | +0.027 | 0.000367113 |
| pt | embedded | 0.000 | 0.000 | +0.000 | 0 | 100.000 | 100.000 | +0.000 | 0 |
| ru | embedded | 94.893 | 94.887 | -0.006 | 1.63103e-05 | 0.000 | 0.000 | +0.000 | 0 |
| ta | embedded | 94.213 | 93.946 | -0.267 | 0.0355198 | 0.000 | 0.000 | +0.000 | 0 |
| te | embedded | 96.999 | 96.982 | -0.017 | 0.000143317 | 0.000 | 0.000 | +0.000 | 0 |
| th | embedded | 100.000 | 100.000 | +0.000 | 0 | 0.000 | 0.000 | +0.000 | 0 |
| tr | embedded | 1.158 | 1.085 | -0.073 | 0.00266298 | 79.675 | 80.321 | +0.646 | 0.208974 |
| uk | embedded | 94.497 | 94.599 | +0.101 | 0.00513744 | 0.000 | 0.000 | +0.000 | 0 |
| vi | embedded | 9.803 | 9.792 | -0.011 | 5.69197e-05 | 6.939 | 6.967 | +0.028 | 0.000404349 |
| yue | embedded | 6.715 | 6.578 | -0.137 | 0.00932177 | 53.252 | 54.251 | +0.999 | 0.49898 |
| zh-Hans | embedded | 0.000 | 0.056 | +0.056 | 0.0015675 | 100.000 | 99.593 | -0.407 | 0.0826228 |

## Settled and transitional reads

| Tag | Role | Reader | Settled reads | Settled CER % | Settled exact % | Transitional reads | Transitional CER % [95% CI] | Transitional exact % [95% CI] |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cs | baseline | embedded | 486 | 0.21 | 95.88 | 242 | 23.81 [20.37, 27.30] | 69.42 [63.27, 74.48] |
| cs | candidate | embedded | 487 | 0.21 | 95.89 | 238 | 22.45 [20.06, 24.82] | 71.01 [66.12, 75.00] |
| en | baseline | embedded | 492 | 0.00 | 100.00 | 240 | 19.66 [17.69, 21.69] | 75.83 [73.14, 78.37] |
| en | candidate | windows:en-US | 750 | 0.24 | 97.33 | 376 | 32.24 [29.06, 35.42] | 48.67 [43.12, 53.37] |
| fil | baseline | embedded | 476 | 0.12 | 97.27 | 234 | 17.79 [15.67, 19.87] | 73.50 [68.35, 77.97] |
| fil | candidate | embedded | 477 | 0.12 | 97.27 | 237 | 16.52 [14.10, 18.97] | 75.53 [70.87, 79.58] |
| hi | baseline | embedded | 489 | 98.26 | 0.00 | 244 | 98.59 [97.85, 99.23] | 0.00 [0.00, 0.00] |
| hi | candidate | pack:devanagari | 487 | 5.87 | 36.76 | 241 | 25.11 [22.37, 27.87] | 20.33 [12.12, 29.41] |
| id | baseline | embedded | 480 | 0.00 | 100.00 | 234 | 20.29 [17.98, 22.59] | 76.07 [73.50, 78.75] |
| id | candidate | embedded | 482 | 0.00 | 100.00 | 238 | 19.50 [17.25, 21.60] | 75.63 [73.17, 78.21] |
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
| nl | baseline | embedded | 483 | 0.00 | 100.00 | 241 | 17.53 [14.70, 20.29] | 78.01 [74.69, 81.47] |
| nl | candidate | embedded | 487 | 0.00 | 100.00 | 240 | 14.07 [10.28, 17.76] | 82.50 [78.28, 86.97] |
| pl | baseline | embedded | 486 | 0.16 | 96.71 | 238 | 14.70 [11.76, 17.68] | 80.25 [75.22, 84.49] |
| pl | candidate | embedded | 481 | 0.15 | 96.88 | 243 | 13.65 [10.75, 16.48] | 81.48 [76.57, 85.71] |
| pt | baseline | embedded | 485 | 0.00 | 100.00 | 234 | 15.15 [12.33, 17.89] | 79.91 [76.09, 83.83] |
| pt | candidate | embedded | 486 | 0.00 | 100.00 | 238 | 16.30 [13.46, 19.14] | 77.73 [74.37, 81.17] |
| ru | baseline | embedded | 487 | 94.89 | 0.00 | 241 | 95.16 [94.87, 95.44] | 0.00 [0.00, 0.00] |
| ru | candidate | pack:eslav | 478 | 0.00 | 100.00 | 235 | 18.22 [15.54, 20.80] | 77.02 [73.84, 80.36] |
| ta | baseline | embedded | 456 | 94.08 | 0.00 | 228 | 95.77 [94.59, 96.86] | 0.00 [0.00, 0.00] |
| ta | candidate | pack:ta | 454 | 0.86 | 83.48 | 216 | 18.35 [15.77, 20.83] | 62.96 [53.77, 71.56] |
| te | baseline | embedded | 472 | 96.99 | 0.00 | 234 | 97.15 [96.52, 97.76] | 0.00 [0.00, 0.00] |
| te | candidate | pack:te | 469 | 4.46 | 53.30 | 235 | 23.52 [20.49, 26.55] | 35.32 [25.10, 45.61] |
| th | baseline | embedded | 492 | 100.00 | 0.00 | 245 | 100.00 [100.00, 100.00] | 0.00 [0.00, 0.00] |
| th | candidate | pack:th | 492 | 0.57 | 90.45 | 244 | 20.12 [16.63, 23.49] | 70.49 [63.75, 76.57] |
| tr | baseline | embedded | 495 | 1.12 | 80.00 | 243 | 18.74 [15.83, 21.66] | 55.97 [46.34, 65.42] |
| tr | candidate | embedded | 497 | 1.10 | 80.28 | 239 | 18.81 [15.81, 21.74] | 56.90 [46.81, 66.80] |
| uk | baseline | embedded | 484 | 94.55 | 0.00 | 243 | 94.89 [94.52, 95.24] | 0.00 [0.00, 0.00] |
| uk | candidate | pack:eslav | 479 | 0.12 | 97.70 | 240 | 16.48 [13.34, 19.35] | 79.17 [74.60, 83.69] |
| vi | baseline | embedded | 489 | 9.80 | 6.95 | 239 | 21.91 [18.91, 24.87] | 5.44 [0.00, 11.91] |
| vi | candidate | embedded | 490 | 9.79 | 6.73 | 241 | 24.40 [21.74, 27.04] | 4.98 [0.00, 11.38] |
| yue | baseline | embedded | 493 | 6.65 | 53.75 | 245 | 24.46 [21.24, 27.55] | 37.96 [27.97, 47.98] |
| yue | candidate | embedded | 491 | 6.76 | 53.16 | 249 | 23.41 [20.04, 26.74] | 40.16 [29.51, 50.59] |
| zh-Hans | baseline | embedded | 493 | 0.03 | 99.80 | 248 | 22.14 [18.74, 25.53] | 77.42 [74.39, 80.56] |
| zh-Hans | candidate | windows:zh-Hans-CN | 755 | 22.52 | 52.45 | 373 | 49.17 [41.77, 56.42] | 30.56 [22.77, 38.07] |

## Whole-path timing

| Tag | Role | Reader | Reads | Cold init ms | First read ms | Median ms | p95 ms | Max ms | Over 250 ms % |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| cs | baseline | embedded | 728 | 29.4 | 87.8 | 94.6 | 107.3 | 116.5 | 0.00 |
| cs | candidate | embedded | 725 | 29.5 | 87.8 | 93.6 | 107.7 | 122.2 | 0.00 |
| en | baseline | embedded | 732 | 30.2 | 88.4 | 94.4 | 106.8 | 118.5 | 0.00 |
| en | candidate | windows:en-US | 1126 | 1.0 | 22.6 | 10.3 | 14.6 | 20.2 | 0.00 |
| fil | baseline | embedded | 710 | 29.8 | 92.2 | 96.8 | 111.6 | 123.1 | 0.00 |
| fil | candidate | embedded | 714 | 28.7 | 92.7 | 95.9 | 110.3 | 119.6 | 0.00 |
| hi | baseline | embedded | 733 | 29.9 | 86.7 | 94.2 | 105.9 | 125.8 | 0.00 |
| hi | candidate | pack:devanagari | 728 | 51.4 | 88.0 | 85.2 | 106.8 | 116.4 | 0.00 |
| id | baseline | embedded | 714 | 29.7 | 88.3 | 96.1 | 110.2 | 120.6 | 0.00 |
| id | candidate | embedded | 720 | 28.9 | 86.6 | 95.6 | 109.4 | 119.7 | 0.00 |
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
| nl | baseline | embedded | 724 | 29.2 | 95.7 | 95.3 | 108.5 | 126.3 | 0.00 |
| nl | candidate | embedded | 727 | 29.9 | 96.8 | 94.7 | 107.5 | 126.2 | 0.00 |
| pl | baseline | embedded | 724 | 30.3 | 89.7 | 94.1 | 108.2 | 117.7 | 0.00 |
| pl | candidate | embedded | 724 | 29.0 | 80.6 | 94.6 | 108.6 | 126.4 | 0.00 |
| pt | baseline | embedded | 719 | 29.6 | 90.0 | 96.1 | 109.6 | 119.6 | 0.00 |
| pt | candidate | embedded | 724 | 29.4 | 93.0 | 95.7 | 108.6 | 116.1 | 0.00 |
| ru | baseline | embedded | 728 | 30.0 | 93.7 | 96.3 | 107.5 | 119.2 | 0.00 |
| ru | candidate | pack:eslav | 713 | 51.1 | 84.2 | 90.2 | 110.3 | 119.1 | 0.00 |
| ta | baseline | embedded | 684 | 30.0 | 86.9 | 101.0 | 117.1 | 134.4 | 0.00 |
| ta | candidate | pack:ta | 670 | 50.3 | 91.8 | 95.0 | 119.7 | 157.6 | 0.00 |
| te | baseline | embedded | 706 | 30.1 | 92.3 | 96.2 | 111.9 | 137.9 | 0.00 |
| te | candidate | pack:te | 704 | 50.6 | 89.9 | 88.0 | 110.9 | 132.1 | 0.00 |
| th | baseline | embedded | 737 | 30.5 | 91.5 | 93.6 | 105.9 | 135.5 | 0.00 |
| th | candidate | pack:th | 736 | 51.3 | 90.9 | 87.8 | 106.7 | 119.0 | 0.00 |
| tr | baseline | embedded | 738 | 29.6 | 91.5 | 93.4 | 106.9 | 118.5 | 0.00 |
| tr | candidate | embedded | 736 | 28.6 | 92.2 | 94.0 | 106.4 | 124.3 | 0.00 |
| uk | baseline | embedded | 727 | 29.3 | 89.3 | 96.6 | 108.5 | 119.3 | 0.00 |
| uk | candidate | pack:eslav | 719 | 49.5 | 87.1 | 90.5 | 110.3 | 117.8 | 0.00 |
| vi | baseline | embedded | 728 | 29.8 | 93.6 | 95.0 | 107.8 | 118.8 | 0.00 |
| vi | candidate | embedded | 731 | 29.2 | 90.7 | 94.1 | 107.4 | 119.4 | 0.00 |
| yue | baseline | embedded | 738 | 29.1 | 88.6 | 92.5 | 105.8 | 111.2 | 0.00 |
| yue | candidate | embedded | 740 | 29.1 | 83.6 | 92.5 | 105.2 | 113.9 | 0.00 |
| zh-Hans | baseline | embedded | 741 | 30.5 | 91.4 | 93.1 | 104.6 | 112.0 | 0.00 |
| zh-Hans | candidate | windows:zh-Hans-CN | 1128 | 1.1 | 36.8 | 13.2 | 20.1 | 34.9 | 0.00 |

## Quiet-host checks and discarded comparisons

Every accepted comparison had three clear preflight samples and zero observed violations. The peak is the highest individual sample in logical cores. A single peak can exceed one core under the two-consecutive-sample rule.

| Tag | Candidate | Preflight samples | Live samples | Peak foreign cores | Discarded attempts | Discard reasons |
| --- | --- | --- | --- | --- | --- | --- |
| cs | embedded | 12 | 196 | 1.26 | 0 | — |
| en | windows:en-US | 12 | 196 | 1.25 | 0 | — |
| fil | embedded | 12 | 196 | 1.23 | 2 | build-or-encode, other-heavy-cpu |
| hi | pack:devanagari | 12 | 196 | 1.30 | 1 | other-heavy-cpu |
| id | embedded | 12 | 196 | 1.04 | 2 | other-heavy-cpu |
| it | embedded | 12 | 196 | 1.30 | 0 | — |
| kk | pack:cyrillic | 12 | 196 | 1.17 | 0 | — |
| ko | pack:korean | 12 | 100 | 1.07 | 0 | — |
| mn | pack:cyrillic | 12 | 196 | 1.25 | 0 | — |
| mr | pack:devanagari | 12 | 196 | 1.12 | 0 | — |
| ms | embedded | 12 | 196 | 1.27 | 0 | — |
| nl | embedded | 12 | 196 | 0.97 | 0 | — |
| pl | embedded | 12 | 196 | 1.40 | 0 | — |
| pt | embedded | 12 | 196 | 1.36 | 0 | — |
| ru | pack:eslav | 12 | 196 | 1.39 | 1 | other-heavy-cpu |
| ta | pack:ta | 12 | 196 | 1.26 | 1 | incomplete-translation-load |
| te | pack:te | 12 | 196 | 0.99 | 0 | — |
| th | pack:th | 12 | 196 | 1.14 | 0 | — |
| tr | embedded | 12 | 196 | 1.02 | 1 | other-heavy-cpu |
| uk | pack:eslav | 12 | 196 | 1.27 | 0 | — |
| vi | embedded | 12 | 196 | 1.15 | 0 | — |
| yue | embedded | 12 | 196 | 1.02 | 0 | — |
| zh-Hans | windows:zh-Hans-CN | 12 | 196 | 1.07 | 0 | — |

### Replayed clip comparisons

| Tag | Candidate | Clip | Rejected attempt | Reason and affected samples or incomplete sessions |
| --- | --- | --- | --- | --- |
| fil | embedded | 1 | attempt-001 | other-heavy-cpu (1) |
| fil | embedded | 2 | attempt-001 | build-or-encode (12), other-heavy-cpu (7) |
| hi | pack:devanagari | 3 | attempt-001 | other-heavy-cpu (1) |
| id | embedded | 1 | attempt-001 | other-heavy-cpu (3) |
| id | embedded | 4 | attempt-001 | other-heavy-cpu (2) |
| ru | pack:eslav | 2 | attempt-001 | other-heavy-cpu (1) |
| ta | pack:ta | 2 | attempt-001 | incomplete-translation-load (1) |
| tr | embedded | 1 | attempt-001 | other-heavy-cpu (1) |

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

### fil

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 0 | 0.00 | 1 | 0.02 |
| spacing | 0 | 0.00 | 98 | 1.84 |
| letter substitution | 12 | 0.11 | 510 | 9.59 |
| letter deletion | 0 | 0.00 | 169 | 3.18 |
| letter insertion | 0 | 0.00 | 129 | 2.43 |
| case | 0 | 0.00 | 6 | 0.11 |
| punctuation | 1 | 0.01 | 33 | 0.62 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 13 | 0.12 | 946 | 17.79 |

Most frequent settled substitutions involving letters or case — I→l (12).

### id

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 0 | 0.00 | 0 | 0.00 |
| spacing | 0 | 0.00 | 103 | 2.06 |
| letter substitution | 0 | 0.00 | 585 | 11.72 |
| letter deletion | 0 | 0.00 | 164 | 3.28 |
| letter insertion | 0 | 0.00 | 128 | 2.56 |
| case | 0 | 0.00 | 3 | 0.06 |
| punctuation | 0 | 0.00 | 30 | 0.60 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 0 | 0.00 | 1013 | 20.29 |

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

### nl

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 0 | 0.00 | 0 | 0.00 |
| spacing | 0 | 0.00 | 105 | 2.16 |
| letter substitution | 0 | 0.00 | 518 | 10.65 |
| letter deletion | 0 | 0.00 | 119 | 2.45 |
| letter insertion | 0 | 0.00 | 75 | 1.54 |
| case | 0 | 0.00 | 1 | 0.02 |
| punctuation | 0 | 0.00 | 35 | 0.72 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 0 | 0.00 | 853 | 17.53 |

Most frequent settled substitutions involving letters or case — none.

### pl

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 0 | 0.00 | 9 | 0.18 |
| spacing | 0 | 0.00 | 83 | 1.69 |
| letter substitution | 12 | 0.12 | 441 | 8.98 |
| letter deletion | 0 | 0.00 | 94 | 1.91 |
| letter insertion | 0 | 0.00 | 69 | 1.40 |
| case | 0 | 0.00 | 3 | 0.06 |
| punctuation | 4 | 0.04 | 23 | 0.47 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 16 | 0.16 | 722 | 14.70 |

Most frequent settled substitutions involving letters or case — I→l (12).

### pt

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 0 | 0.00 | 5 | 0.11 |
| spacing | 0 | 0.00 | 112 | 2.43 |
| letter substitution | 0 | 0.00 | 373 | 8.11 |
| letter deletion | 0 | 0.00 | 106 | 2.30 |
| letter insertion | 0 | 0.00 | 61 | 1.33 |
| case | 0 | 0.00 | 2 | 0.04 |
| punctuation | 0 | 0.00 | 38 | 0.83 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 0 | 0.00 | 697 | 15.15 |

Most frequent settled substitutions involving letters or case — none.

### tr

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 107 | 1.12 | 82 | 1.75 |
| spacing | 0 | 0.00 | 86 | 1.83 |
| letter substitution | 0 | 0.00 | 453 | 9.66 |
| letter deletion | 0 | 0.00 | 155 | 3.30 |
| letter insertion | 0 | 0.00 | 75 | 1.60 |
| case | 0 | 0.00 | 0 | 0.00 |
| punctuation | 0 | 0.00 | 28 | 0.60 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 107 | 1.12 | 879 | 18.74 |

Most frequent settled substitutions involving letters or case — ı→i (74), İ→i (33).

### vi

| Edit type | Settled edits | Per 100 settled characters | Transitional edits | Per 100 transitional characters |
| --- | --- | --- | --- | --- |
| empty read | 0 | 0.00 | 0 | 0.00 |
| diacritic | 129 | 1.30 | 104 | 2.14 |
| spacing | 24 | 0.24 | 91 | 1.87 |
| letter substitution | 2 | 0.02 | 371 | 7.63 |
| letter deletion | 819 | 8.24 | 420 | 8.64 |
| letter insertion | 0 | 0.00 | 51 | 1.05 |
| case | 0 | 0.00 | 0 | 0.00 |
| punctuation | 0 | 0.00 | 28 | 0.58 |
| other | 0 | 0.00 | 0 | 0.00 |
| All edits | 974 | 9.80 | 1065 | 21.91 |

Most frequent settled substitutions involving letters or case — ả→à (22), ứ→ú (14), ọ→o (12), ô→ồ (12), ị→i (12).
