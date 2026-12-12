# Korean reader comparison after retaining word spaces

Automatic prefers the optional 13.4 MB Korean PP-OCRv5 pack, with Windows OCR as fallback. The pack returned more correct lines in every clip. Windows was faster. Both finished each measured offline read within the 250 ms capture interval.

This is a Korean-specific comparative decision for an existing language under [ADR-0012](../adr/0012-downloadable-ocr-recognizer-packs.md). **The four-clip live gate is incomplete.** The original gate and its thresholds are unchanged. The [previous x64 run](2026-12-12-ocr-reader-intervals-x64.md) had no Windows Korean baseline and removed Korean word spaces during application cleanup. It cannot establish which reader is better.

## Method

Application commit `4c939d8a3b4bd9a5759b7b0963d773f1becc824e`, native release evaluation builds, reviewed Core 0.3.2 on both architectures. Windows 11 at 125% scaling.

- ARM64 build 26300.10248, Snapdragon X Elite X1E80100, 31.6 GiB RAM, Adreno X1-85 31.0.148.0. Core executable SHA-256 `80e3b4183a7180a91b415dd28d4e68040187b564305a7d3e09311b63461efa88`.
- x64 build 26300.10075, Intel Core Ultra 7 255HX, 31.3 GiB RAM, Intel Graphics 32.0.101.8132 and NVIDIA RTX 5060 Laptop 32.0.16.2140. Core executable SHA-256 `0869e277d359e06248de70b9fce4c7e7473ae16ae07f74d84780224c9f16d014`. Windows Korean was unavailable here.

The [round two](../../evals/ocr-readers/round2/README.md) authored Korean clips are identical on both hosts. Decode each block to BGRA with FFmpeg, cropping the 960 × 96 strip at (0, 420). For each clip use fresh processes in Windows, pack, pack, Windows order, omitting Windows on x64. Warm each process with frame 12 of the practice cue. Pass each strip to the application's `RecognitionMode::from_config(&TranslationConfig::default()).recognize` with the reader forced for comparison. Windows uses the subtitle glyph mask and the pack uses the raw recognition path with two threads. Score the returned text after application cleanup, preserving spaces and punctuation with NFC normalization. Use cue-relative frames 4, 6, …, 18 for the first pair and 5, 7, …, 19 for the second. Each reader sees every settled frame exactly once. This measures recognition and cleanup without capture, translation or UI time.

## Offline results

There are 40 distinct lines, each sampled 16 times. The samples within a line are correlated. No measured frame produced an empty read.

| Architecture and reader | Exact frames | Character edits / reference characters | Lines exact on all 16 frames | Median / p95 / max ms |
| --- | ---: | ---: | ---: | ---: |
| ARM64 Windows Korean | 160/640 | 738/6736 | 8/40 | 4.61 / 6.09 / 7.35 |
| ARM64 Korean pack | 579/640 | 83/6736 | 35/40 | 45.32 / 49.90 / 69.59 |
| x64 Korean pack | 580/640 | 81/6736 | 35/40 | 92.16 / 97.62 / 113.08 |

ARM64 Windows read 80/320 frames exactly in each pass. The pack read 291/320 and 288/320. Per clip the Windows counts were 53, 75, 32 and 0 of 160. The pack counts were 137, 150, 148 and 144.

### Per-cue counts

Each pair below gives exact reads out of 16, then total character edits. Cue order follows the [authored corpus](../../evals/ocr-readers/round2/dialogue.tsv) within each clip.

| Clip | Reader | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | ARM64 Windows | 0/32 | 2/14 | 3/25 | 16/0 | 0/32 | 0/16 | 0/16 | 16/0 | 0/16 | 16/0 |
| 2 | ARM64 Windows | 0/16 | 16/0 | 15/1 | 12/8 | 0/29 | 16/0 | 0/36 | 16/0 | 0/24 | 0/32 |
| 3 | ARM64 Windows | 0/24 | 0/16 | 0/48 | 0/20 | 16/0 | 0/16 | 0/22 | 16/0 | 0/16 | 0/16 |
| 4 | ARM64 Windows | 0/16 | 0/32 | 0/16 | 0/32 | 0/23 | 0/16 | 0/32 | 0/64 | 0/16 | 0/16 |
| 1 | ARM64 pack | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 | 0/16 | 9/7 | 16/0 | 16/0 | 16/0 |
| 1 | x64 pack | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 | 0/16 | 10/6 | 16/0 | 16/0 | 16/0 |
| 2 | Both packs | 6/10 | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 |
| 3 | Both packs | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 | 4/12 | 16/0 |
| 4 | ARM64 pack | 16/0 | 16/0 | 16/0 | 16/0 | 0/38 | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 |
| 4 | x64 pack | 16/0 | 16/0 | 16/0 | 16/0 | 0/37 | 16/0 | 16/0 | 16/0 | 16/0 | 16/0 |

## Native playback under CPU translation load

Only clean completed blocks are included. Other attempts exceeded the foreign CPU budget. These counts are separate from offline scoring. A delivered cue requires an exact source plus a nonempty translated event for that capture. It does not assess translation quality.

- ARM64 clip 2, Windows, pack, pack, Windows. Exact settled reads were 41/96, 81/81, 74/75 and 43/97. Correct cue delivery was 5/10, 10/10, 9/10 and 5/10. Median read times were 14.7, 62.8, 60.0 and 15.1 ms. The pack was slower than the relative latency budget. No read exceeded 250 ms.
- x64 clip 4, pack only. Exact settled reads were 52/57 and 53/59. Both sessions delivered 9/10 correct cues. Median times were 98.9 and 93.4 ms. No read exceeded 250 ms.

The remaining live blocks, an x64 Windows Korean comparison and real footage remain unverified. Keep tracking those separately in #481 and #493. Compatibility and explicit Windows selections stay on Windows OCR.


## First setup

Windows 11 x64 at 125% with Korean selected as the source. Only the Korean pack is selected by default.

![Korean setup selection](2026-12-12-korean-reader-comparison.png)
