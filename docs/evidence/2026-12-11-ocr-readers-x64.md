# Which subtitle readers passed on Windows x64?

**Superseded for admission.** These historical point estimates combine cue
changes with settled reads on four unique lines per language. Use the
[forty-line amendment](../../evals/ocr-readers/README.md#preregistered-second-round)
for current decisions.

Four of 23 language and reader comparisons passed on x64. Three covered new subtitle sources. All four passing readers delivered the correct source to the overlay in all eight opportunities.

| Language | Reader | Correct cues, baseline → candidate | Character error | Exact reads |
|---|---|---:|---:|---:|
| Filipino | Embedded PP-OCRv6 | 8 → 8 | 4.75% | 94.20% |
| Mongolian | Cyrillic pack | 0 → 8 | 4.66% | 94.44% |
| Telugu | Telugu pack | 0 → 8 | 4.62% | 90.91% |
| English | Installed Windows reader | 8 → 8 | 2.12% | 97.22% |

Eighteen comparisons failed one or more limits. Vietnamese had 14.70% character error and 21.21% exact reads with v6. Korean lacked its shipping Windows baseline. The Korean pack alone had 32.57% character error and delivered zero exact cues. The Telugu pack read the four held-out lines well but missed its separate practice sentence in all eight still-image variants. The evidence covers this authored set on one CPU profile.

## Build and method

The tested checkout was `cbe73d435bd57a278f1298b97ecad5f9895da004`. The
thresholds and held-out dialogue were committed first at `ac1638a`. Both
lanes used the same optimized native app with the evaluation feature,
the same pinned Core 0.3.0, and the same installed HY-MT model. Each reader
started in a fresh application session. The seven packs were installed by
`ocrPackInstall` in the isolated development partition. Core verified the
translation model imported from scratch storage.

| Release artifact | SHA-256 |
|---|---|
| Native evaluation application | `a517cb6cbdc66292109fa0fef938baa4f3d25c55df1338359b4fbf4fbbd20874` |
| Sub 1 synthetic OCR example | `dc24abde9388e032c74b4951967fe06a53ae09fac1151c5549b8c7237c83dbef` |
| Core 0.3.0 | `9a2467189142d04a94c778023f133d9ab4e99b1a55480dd8b7bff9339b598078` |
| CPU translation server | `ab6a049eec02268e5a5fd240b74ef451170ab9a19f3ac7d830b9389dfc1b5b31` |
| HY-MT1.5-1.8B Q4_K_M | `4383ac0c3c8e476de98ff979c2a3f069f8c4fb385e7860cf2d28da896cc477c7` |

The host had an Intel Core Ultra 7 255HX, 31.3 GiB usable RAM and Windows 11
build 26300. The 2560 × 1440 desktop ran at 125% scaling on Virtual Display
Driver 11.30.4.434. Intel Graphics driver 32.0.101.8132 and GeForce RTX 5060
Laptop driver 32.0.16.2140 were present. The profile used CPU-only translation
and subtitle filtering. PP-OCR used two threads. Windows OCR controls its own
threading.

The [reader gate](../../evals/ocr-readers/README.md) played an original
animated ferry crossing at 1×. Each ten-second clip contained a two-second
practice cue, then four two-second held-out cues. The remaining capture
pipeline, including the confidence filter, band selection, translation queue
and native overlay, used the application's normal settings. At every held-out
cue onset the runner also submitted the same English-to-Chinese translation
request. The overlay received actual application events. A correct cue required
a translated event with the exact source text and its originating capture ID.
The player allowed 1.5 seconds for final overlay deliveries after the scheduled
translation requests finished.

The generator made 33 video clips and 260 practice images. The fonts were
Segoe UI and Arial for Latin and Cyrillic, Microsoft JhengHei and Microsoft
YaHei for Traditional Chinese and Cantonese, Microsoft YaHei and SimSun for
Simplified Chinese, Yu Gothic and MS Gothic for Japanese, and Malgun Gothic
for Korean. Thai used Leelawadee UI and Tahoma. Hindi and Marathi used Nirmala
UI and Aparajita, Tamil used Nirmala UI and Vijaya, and Telugu used Nirmala
UI and Nirmala Text. Arabic-script and Hebrew fixtures used Tahoma and Arial.
One Korean family passed the font check on this installation. The
[media checksums](2026-12-11-ocr-reader-media-x64.sha256) identify the generated
pixels and video. FFmpeg 9.0.2 and Pillow 13.0.0 produced this set. Footage and
dialogue use the repository license. Windows supplies the licensed fonts.
[Microsoft's font licensing guidance](https://learn.microsoft.com/en-us/typography/fonts/font-faq)

## Windows OCR coverage

The online Windows capability query required elevation. The available
recognizers reported by the Windows OCR API through Core were `en-US` and
`zh-Hans-CN`. Both were measured. This records installed coverage on the
test host. The clean Windows installable-capability inventory, the Korean
Windows baseline, and Windows Vietnamese remain unverified.

## Held-out results

The 90 playbacks produced 3,243 scored captures from the marked 960 × 96 subtitle strip. All 360 scheduled translation requests returned successfully. English and Simplified Chinese contributed installed Windows comparisons. The nine Latin additions, Cantonese and Vietnamese used independent embedded-reader sessions in both roles. The seven packs used their manifest IDs. Model and dictionary hashes are in the [pinned pack manifest](../../core/config/ocr-packs.v1.json).

Each lane had two sessions with four held-out cues each. Cold figures are median reader initialization and first visible read across the sessions. Steady timings include capture, Core transport, recognition and Sub 1 confidence filtering. P95 is the time by which 95% of reads finished. CER counts character insertions, deletions and substitutions, divided by the reference length. Exact counts complete matching reads. Distinct counts how many different strings appeared during one unchanged cue, including an empty string. Each correct overlay delivery counts once per cue per session.

| Language | Role and reader | Reads | Cold init / first read ms | Median ms | p95 ms | Max ms | >250 ms % | Correct overlay | CER % | Exact % | Median distinct | Decision |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| en | baseline · embedded | 74 | 30.7 / 93.6 | 92.2 | 107.3 | 112.8 | 0.00 | 8/8 | 1.09 | 98.65 | 1 | reference |
| en | candidate · windows:en-US | 108 | 0.8 / 25.9 | 9.8 | 12.8 | 15.5 | 0.00 | 8/8 | 2.12 | 97.22 | 1 | pass |
| zh-Hans | baseline · embedded | 71 | 30.9 / 96.3 | 92.8 | 109.3 | 127.8 | 0.00 | 8/8 | 7.00 | 92.96 | 2 | reference |
| zh-Hans | candidate · windows:zh-Hans-CN | 108 | 1.0 / 33.3 | 12.6 | 21.2 | 22.5 | 0.00 | 0/8 | 33.71 | 0.00 | 2 | fail (CER, exact, overlay) |
| yue | baseline · embedded | 75 | 30.6 / 99.0 | 86.3 | 102.3 | 111.7 | 0.00 | 4/8 | 14.55 | 46.67 | 2 | reference |
| yue | candidate · embedded | 73 | 30.7 / 97.5 | 92.9 | 103.9 | 105.7 | 0.00 | 4/8 | 18.59 | 43.84 | 2.5 | fail (CER, exact, distinct) |
| ko | baseline · Windows Korean (unavailable) | — | — | — | — | — | — | — | — | — | — | — |
| ko | candidate · pack:korean | 67 | 69.2 / 89.9 | 93.7 | 111.5 | 121.3 | 0.00 | 0/8 | 32.57 | 0.00 | 2 | unverified (Shipping baseline unavailable) |
| pt | baseline · embedded | 71 | 30.3 / 87.8 | 93.5 | 112.0 | 118.8 | 0.00 | 8/8 | 6.64 | 76.06 | 2 | reference |
| pt | candidate · embedded | 73 | 30.8 / 91.1 | 94.3 | 113.2 | 118.5 | 0.00 | 8/8 | 8.47 | 75.34 | 2 | fail (CER) |
| it | baseline · embedded | 71 | 31.6 / 94.4 | 92.7 | 110.3 | 118.6 | 0.00 | 6/8 | 6.97 | 70.42 | 2 | reference |
| it | candidate · embedded | 72 | 30.6 / 94.4 | 95.6 | 114.2 | 118.2 | 0.00 | 6/8 | 5.62 | 70.83 | 1.5 | fail (CER) |
| nl | baseline · embedded | 72 | 30.9 / 98.2 | 93.7 | 109.9 | 117.0 | 0.00 | 8/8 | 4.33 | 94.44 | 1.5 | reference |
| nl | candidate · embedded | 72 | 29.9 / 97.5 | 93.4 | 109.9 | 113.4 | 0.00 | 8/8 | 7.36 | 90.28 | 2 | fail (CER) |
| cs | baseline · embedded | 73 | 30.5 / 88.3 | 89.3 | 108.4 | 128.1 | 0.00 | 6/8 | 8.14 | 68.49 | 2 | reference |
| cs | candidate · embedded | 75 | 30.5 / 94.2 | 91.1 | 104.4 | 110.6 | 0.00 | 6/8 | 8.06 | 69.33 | 2 | fail (CER, exact) |
| ms | baseline · embedded | 72 | 30.1 / 92.3 | 96.4 | 111.5 | 114.2 | 0.00 | 8/8 | 3.43 | 94.44 | 1.5 | reference |
| ms | candidate · embedded | 72 | 30.6 / 102.2 | 93.8 | 111.2 | 116.8 | 0.00 | 8/8 | 5.20 | 93.06 | 2 | fail (CER) |
| fil | baseline · embedded | 69 | 32.2 / 87.4 | 94.6 | 113.9 | 124.6 | 0.00 | 8/8 | 4.76 | 94.20 | 1.5 | reference |
| fil | candidate · embedded | 69 | 30.5 / 100.3 | 100.9 | 110.3 | 116.7 | 0.00 | 8/8 | 4.75 | 94.20 | 1.5 | pass |
| tr | baseline · embedded | 71 | 30.0 / 97.0 | 93.2 | 108.4 | 118.0 | 0.00 | 6/8 | 3.53 | 74.65 | 1 | reference |
| tr | candidate · embedded | 73 | 30.7 / 86.6 | 93.4 | 109.2 | 116.7 | 0.00 | 6/8 | 8.38 | 68.49 | 2 | fail (CER, exact) |
| pl | baseline · embedded | 72 | 31.3 / 97.2 | 91.4 | 106.7 | 110.2 | 0.00 | 8/8 | 7.61 | 91.67 | 2 | reference |
| pl | candidate · embedded | 73 | 30.5 / 88.9 | 88.1 | 110.8 | 115.0 | 0.00 | 8/8 | 6.33 | 93.15 | 2 | fail (CER) |
| id | baseline · embedded | 70 | 31.7 / 98.2 | 91.0 | 119.3 | 144.7 | 0.00 | 8/8 | 6.60 | 92.86 | 2 | reference |
| id | candidate · embedded | 72 | 31.0 / 88.2 | 94.3 | 112.8 | 116.2 | 0.00 | 8/8 | 7.21 | 91.67 | 2 | fail (CER) |
| ru | baseline · embedded | 74 | 30.6 / 91.0 | 88.4 | 112.3 | 117.3 | 0.00 | 0/8 | 95.02 | 0.00 | 1.5 | reference |
| ru | candidate · pack:eslav | 69 | 53.5 / 83.3 | 83.6 | 112.3 | 120.1 | 0.00 | 8/8 | 7.63 | 91.30 | 2 | fail (CER) |
| uk | baseline · embedded | 71 | 35.7 / 86.6 | 79.7 | 124.1 | 214.5 | 0.00 | 0/8 | 95.00 | 0.00 | 1 | reference |
| uk | candidate · pack:eslav | 66 | 58.7 / 82.1 | 99.4 | 148.1 | 159.7 | 0.00 | 8/8 | 8.72 | 87.88 | 2 | fail (CER, median) |
| kk | baseline · embedded | 75 | 32.4 / 78.8 | 78.9 | 105.7 | 110.4 | 0.00 | 0/8 | 94.94 | 0.00 | 1.5 | reference |
| kk | candidate · pack:cyrillic | 66 | 58.8 / 81.9 | 81.4 | 121.9 | 145.8 | 0.00 | 6/8 | 10.40 | 53.03 | 2 | fail (CER, exact) |
| mn | baseline · embedded | 74 | 30.4 / 100.3 | 93.1 | 106.7 | 112.3 | 0.00 | 0/8 | 95.92 | 0.00 | 1 | reference |
| mn | candidate · pack:cyrillic | 72 | 53.3 / 93.8 | 96.4 | 109.7 | 113.6 | 0.00 | 8/8 | 4.66 | 94.44 | 1.5 | pass |
| th | baseline · embedded | 70 | 31.0 / 80.2 | 85.4 | 126.1 | 206.2 | 0.00 | 0/8 | 100.00 | 0.00 | 1.5 | reference |
| th | candidate · pack:th | 70 | 53.4 / 95.7 | 85.1 | 196.2 | 307.3 | 2.86 | 8/8 | 8.64 | 87.14 | 2 | fail (CER, p95, over250) |
| hi | baseline · embedded | 72 | 34.1 / 83.0 | 72.9 | 110.2 | 116.7 | 0.00 | 0/8 | 99.92 | 0.00 | 1.5 | reference |
| hi | candidate · pack:devanagari | 69 | 59.9 / 83.5 | 80.4 | 118.9 | 152.9 | 0.00 | 6/8 | 11.38 | 66.67 | 2 | fail (CER, exact) |
| mr | baseline · embedded | 67 | 33.6 / 106.5 | 78.4 | 144.9 | 279.8 | 1.49 | 0/8 | 93.69 | 0.00 | 4 | reference |
| mr | candidate · pack:devanagari | 64 | 138.0 / 114.2 | 112.5 | 189.9 | 253.8 | 1.56 | 4/8 | 13.22 | 45.31 | 2 | fail (CER, exact, median, p95) |
| ta | baseline · embedded | 62 | 33.9 / 91.5 | 98.5 | 134.8 | 144.7 | 0.00 | 0/8 | 93.85 | 0.00 | 5.5 | reference |
| ta | candidate · pack:ta | 63 | 78.7 / 112.0 | 102.6 | 125.0 | 141.8 | 0.00 | 8/8 | 11.16 | 87.30 | 2 | fail (CER) |
| te | baseline · embedded | 70 | 31.3 / 85.2 | 88.6 | 113.1 | 115.5 | 0.00 | 0/8 | 98.52 | 0.00 | 2.5 | reference |
| te | candidate · pack:te | 66 | 61.6 / 84.5 | 90.4 | 121.4 | 134.6 | 0.00 | 8/8 | 4.62 | 90.91 | 1.5 | pass |
| vi | baseline · embedded | 69 | 92.0 / 98.1 | 87.2 | 120.1 | 121.7 | 0.00 | 2/8 | 12.07 | 24.64 | 1.5 | reference |
| vi | candidate · embedded | 66 | 31.9 / 77.2 | 93.7 | 122.9 | 182.9 | 0.00 | 2/8 | 14.70 | 21.21 | 2 | fail (CER, exact) |

## Scope and release decisions

The 33 generated clips each contain one practice line and four different held-out lines. The 260 synthetic practice images cover every source in the matrix. The release example ran 268 image/reader checks across the 23 comparisons and matched the practice line exactly in 146. The [per-cue evidence](2026-12-11-ocr-readers-x64.jsonl) includes the two independent runs, translation request times, practice exact counts and per-cue edits for each language. The [media checksums](2026-12-11-ocr-reader-media-x64.sha256) cover all 293 generated fixtures. Large media and raw text traces stay in scratch.

The overlay check ends when the overlay window receives a translated event with the correct original text. Physical overlay composition, translation meaning, GPU translation load, other footage styles and ARM64 are unverified. Use the [native run instructions](../../evals/ocr-readers/README.md#native-run-on-x64-or-arm64) for the other architecture.

An unrelated translation server started during the first Marathi baseline and was present during the Tamil, Telugu and Vietnamese comparisons. Its CPU use during individual captures is unknown. Both lanes received the specified workload. Those timing figures include any other load on the shared host.

The registry has one reader list across architectures. This work records Filipino's embedded pass on x64. Mongolian and Telugu additionally need Core's per-language reader type to support a pack ID before a Core release can advertise either mapping. The measured executable supports selecting those IDs directly. An updated Core release and consumer pin are needed to offer a new mapping through Sub 1. Vietnamese remains a candidate.
