# Arabic-script recognition order on x64

Core's Arabic pack read 8 of 20 Arabic frames exactly after row assembly and
reordering. Character error fell for all four languages. Persian, Urdu and
Uyghur each had zero exact lines. All four remain candidate sources.

| Language | Reference characters | Raw errors (CER) | Logical errors (CER) | Exact lines, raw → logical |
| --- | ---: | ---: | ---: | ---: |
| Arabic | 380 | 327 (86.05%) | 44 (11.58%) | 0 → 8/20 |
| Persian | 352 | 287 (81.53%) | 66 (18.75%) | 0 → 0/20 |
| Urdu | 364 | 289 (79.40%) | 118 (32.42%) | 0 → 0/20 |
| Uyghur | 332 | 304 (91.57%) | 143 (43.07%) | 0 → 0/20 |

Both x64 release builds used the same [pinned pack](../../core/config/ocr-packs.v1.json),
two CPU threads and the same pixels through Core API 1. Commit `c8f99b1`
returned raw text. Commit `6ce635c` returned logical text. Each language had
five authored fictional lines rendered at 32 and 48 px on two backgrounds,
solid grey and seeded noise with uneven lighting. Windows Presentation
Foundation shaped the text right to left at 96 DPI on 896 × 112 strips.
Tahoma covered every reference character for Arabic, Persian and Urdu.
Microsoft Uighur covered every reference character for Uyghur.

Character error rate (CER) is the total edits divided by the total reference
characters after Unicode NFC normalization. Spaces, punctuation and case
count. An exact line matches the entire reference. All 80 frames had one
detected box. A separate [two-row fixture](../../core/tests/fixtures/ocr/subtitle-ar.png)
produced three raw boxes and two correct logical lines.

The base commit `fa0ea63` and `6ce635c` returned identical bytes for all
20 control reads. Six covered the embedded reader before and after switching
packs. Fourteen covered two matching frames for each of the seven previous
packs. The comparison included the boxes and confidence scores.

## Crop time

| Language | Recognition only, median / p95 / max (ms) | Including logical row assembly, median / p95 / max (ms) |
| --- | ---: | ---: |
| Arabic | 19.14 / 27.21 / 27.30 | 19.14 / 27.22 / 27.31 |
| Persian | 21.19 / 25.56 / 33.17 | 21.20 / 25.56 / 33.18 |
| Urdu | 19.13 / 21.40 / 22.34 | 19.14 / 21.41 / 22.35 |
| Uyghur | 19.29 / 21.75 / 26.91 | 19.29 / 21.76 / 26.92 |

The timing run used the release code from `6ce635c` on the detected crops,
with one warm-up per language. The timer started before recognition resizing
and inference. It recorded elapsed time after decoding and again after
filtering and reading-order conversion. Every timed result matched the API
text. Across 80 crops the extra step took 6.20 µs median and 8.00 µs at p95
(nearest rank). Detection, capture and transport were outside the timer.

The host ran Windows 11 build 26300 on an Intel Core Ultra 7 255HX with 20
logical processors and 31.3 GiB RAM. Core used a development storage partition
and CPU OCR. No translator or display capture ran in the measurement. The
synthetic backgrounds, single font per language and repeated references limit
what these scores say about real subtitles. Per-language admission still
requires the [multilingual OCR gate](../adr/0012-downloadable-ocr-recognizer-packs.md).
