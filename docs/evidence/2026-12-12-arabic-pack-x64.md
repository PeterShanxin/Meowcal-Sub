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
returned raw text. Commit `b1da1b3` returned logical text. Each language had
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

## Crop time

| Language | Recognition only, median / p95 / max (ms) | Including logical row assembly, median / p95 / max (ms) |
| --- | ---: | ---: |
| Arabic | 20.50 / 28.06 / 29.21 | 20.53 / 28.07 / 29.22 |
| Persian | 18.65 / 24.13 / 25.57 | 18.65 / 24.14 / 25.57 |
| Urdu | 18.92 / 30.49 / 36.39 | 18.92 / 30.49 / 36.40 |
| Uyghur | 18.83 / 21.09 / 21.87 | 18.84 / 21.10 / 21.88 |

The timing run used the release code from `b1da1b3` on the detected crops,
with one warm-up per language. The timer started before recognition resizing
and inference. It recorded elapsed time after decoding and again after
filtering and reading-order conversion. Every timed result matched the API
text. Across 80 crops the extra step took 5.85 µs median and 9.20 µs at p95
(nearest rank). Detection, capture and transport were outside the timer.

The host ran Windows 11 build 26300 on an Intel Core Ultra 7 255HX with 20
logical processors and 31.3 GiB RAM. Core used a development storage partition
and CPU OCR. No translator or display capture ran in the measurement. The
synthetic backgrounds, single font per language and repeated references limit
what these scores say about real subtitles. Per-language admission still
requires the [multilingual OCR gate](../adr/0012-downloadable-ocr-recognizer-packs.md).
