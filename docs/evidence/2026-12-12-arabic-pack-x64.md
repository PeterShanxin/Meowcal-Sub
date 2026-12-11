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

## Which errors remain after reordering?

The two x64 release builds returned identical recognition results on all 176
frames. The baseline used the logical-order reader above. Commit `20abaca`
also expands Arabic presentation forms and merges spaces at box boundaries.
The 80 original frames used the same pixels and references as the first run.
The 96 fresh frames used six new fictional lines per language, fixed before
the change, with the same fonts, sizes and backgrounds. Each frame had one
detected box covering all its text. Neither set produced a presentation form.

| Language | Original CER, both builds | Original exact | Fresh CER, both builds | Fresh exact |
| --- | ---: | ---: | ---: | ---: |
| Arabic | 44/380 (11.58%) | 8/20 (40%) | 62/420 (14.76%) | 8/24 (33.33%) |
| Persian | 66/352 (18.75%) | 0/20 | 111/452 (24.56%) | 0/24 |
| Urdu | 118/364 (32.42%) | 0/20 | 169/432 (39.12%) | 0/24 |
| Uyghur | 143/332 (43.07%) | 0/20 | 177/492 (35.98%) | 0/24 |

Each cell below gives original / fresh character edits. Each edit appears
once. Where equally short alignments existed, the count favored retaining
matching characters, then substitutions within the same letter or digit family.
An adjacent swap costs two edits under the CER metric.

| Observed difference | Arabic | Persian | Urdu | Uyghur |
| --- | ---: | ---: | ---: | ---: |
| Word space within a box | 4 / 4 | 0 / 3 | 5 / 11 | 9 / 11 |
| Zero-width non-joiner (ZWNJ) | 0 / 0 | 0 / 8 | 0 / 0 | 0 / 0 |
| Yeh, kaf or heh family | 0 / 0 | 24 / 48 | 43 / 63 | 0 / 0 |
| Similar-looking Uyghur letters | 0 / 0 | 0 / 0 | 0 / 0 | 51 / 55 |
| Diacritic or tatweel | 0 / 2 | 0 / 0 | 0 / 0 | 0 / 0 |
| Foldable Arabic presentation form | 0 / 0 | 0 / 0 | 0 / 0 | 0 / 0 |
| Punctuation | 14 / 17 | 10 / 20 | 10 / 17 | 12 / 18 |
| Digit written in another script | 0 / 0 | 8 / 4 | 4 / 4 | 8 / 0 |
| Other digit error | 9 / 8 | 14 / 10 | 9 / 8 | 8 / 8 |
| Wrong order | 0 / 14 | 0 / 0 | 0 / 0 | 0 / 0 |
| Other letter misread, omitted or added | 17 / 17 | 10 / 18 | 47 / 66 | 55 / 85 |
| **Total** | **44 / 62** | **66 / 111** | **118 / 169** | **143 / 177** |

All 14 order edits came from seven misplaced shaddas, the Arabic consonant
doubling mark. Three swapped with a letter and four with a space. One other
shadda was extra and another became a fatha. Tatweel contributed zero edits. Latin
letters already missing from recognition accounted for 43 of the original
edits and 61 of the fresh edits. In Uyghur the reader frequently confused
distinct vowels, including U+06C8 (YU) and U+0648 (WAW).

The pack dictionary has 747 entries and 716 distinct characters. The decoder
also supplies a space. It can emit every reference character except ZWNJ
(U+200C), which keeps adjacent Persian letters from joining. Four of the
eight reference ZWNJs disappeared and four became spaces. The dictionary
covers the tested Persian, Urdu and Uyghur letters, all three digit sets,
the common vowel marks, shadda, tatweel and the tested punctuation. Eight
distinct dictionary characters have Arabic presentation forms that expand
under Unicode compatibility normalization. The Core tests exercise single-letter
shapes, multi-letter ligatures and two boxes supplying the same word separator.
Comparing the two builds also produced byte-identical replies on all 20
control reads from the embedded recognizer and the seven other packs.

### Language-specific spelling estimate for Sub 1

These offline estimates change only the prediction and score the original
reference. The first mapping changes Arabic kaf and yeh to Persian kaf and
yeh for Persian and Urdu (`ك→ک`, `ي→ی`). For Uyghur it changes Persian kaf
to Arabic kaf (`ک→ك`). The broader mapping also changes `ى→ی` in Persian
and Urdu, `ه→ہ` in Urdu, and `ه→ە` in Uyghur. Arabic uses the identity mapping.

| Language | First mapping CER, original / fresh | Exact lines, original / fresh | Broader mapping CER, original / fresh | Exact lines, original / fresh |
| --- | ---: | ---: | ---: | ---: |
| Arabic | 11.58% / 14.76% | 8/20 / 8/24 | 11.58% / 14.76% | 8/20 / 8/24 |
| Persian | 15.34% / 16.59% | 8/20 / 0/24 | 11.93% / 13.94% | 8/20 / 4/24 |
| Urdu | 25.55% / 33.56% | 3/20 / 0/24 | 22.25% / 29.86% | 3/20 / 0/24 |
| Uyghur | 43.07% / 35.98% | 0/20 / 0/24 | 38.25% / 33.54% | 0/20 / 0/24 |

For #486, Sub 1 could apply a mapping to a copy of each accepted line after
confidence filtering and cleanup, before duplicate detection and translation.
The reader would need the selected source language. A blanket heh replacement
can corrupt Urdu aspirated consonants and quotations in other languages.
Distinguishing Uyghur vowels also requires more than their visual shape.
These estimates cover two small fictional sets on x64. The per-language
admission gate remains pending.
