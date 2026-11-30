# Index visual translation A/B (Windows NUC, 2026-11-30)

Keep PP-OCRv6 → HY-MT1.5 for live subtitles. On this CPU, Index image-direct was 6.5× slower at the median and didn't solve background text. A user-triggered still-image mode is a better candidate than an always-on replacement or fallback.

| Measured on identical frame crops | PP-OCRv6 → HY-MT1.5 | Index image-direct |
| --- | ---: | ---: |
| Requests / transport errors | 66 / 0 | 66 / 0 |
| Median / p95 / max wall time | 378 / 702 / 928 ms | 2457 / 2839 / 2941 ms |
| Median CPU time, summed across worker processes | 1563 ms | 9750 ms |
| Rapid requests within a 1 s compute budget | 30/30 | 0/30 |
| Peak sampled resident working set | 2089 MiB | 5088 MiB |
| Peak sampled process commit | 1078 MiB | 4490 MiB |
| Intended subtitle translated without unrelated additions | 52/60 | 47/60 |
| Steady EN→ZH | 11/12 | 12/12 |
| Rapid EN→ZH | 29/30 | 26/30 |
| One-character ZH→EN | 12/12 | 7/12 |
| Subtitle mixed with in-scene text | 0/6 | 2/6 |
| Scene-only frames that emitted a translation | 4/4 | 4/4 |
| Truly text-free frames with semantically false output | 0/2 | 1/2 |

Baseline OCR alone: 116/146 ms p50/p95. HY: 261/568 ms on the 64 nonempty OCR results. Index hallucinated “色彩测试图” on one blank and returned “没有字幕” instead of the requested exact `NO_SUBTITLE` token on the other; neither would be suppressed by code that only recognizes the marker. Index recovered “We have ten minutes” where OCR merged words and HY lost the exact number. For repeated “I can go,” PP-OCR misread “0 / can go,” HY still recovered the intended possibility, and Index dropped the modal meaning. This frame-level A/B does not apply the app's temporal gate; see [the separate gate replay](README.md).

## Resident-memory control

Index default rose from 2478 MiB resident after request 1 to 5088 MiB after request 66. Adding `--cache-ram 0 --no-cache-prompt --ctx-checkpoints 0` lowered sampled peak from 3430 to 2379 MiB resident and 2828 to 1775 MiB commit over the **same first 24** requests. Latency was essentially unchanged (p50/p95 2481/2636 → 2464/2665 ms). Four responses differed in wording or punctuation, but their meanings did not. This indicates configuration-dependent growth, not a 5 GiB intrinsic model requirement. No long-session claim is made for the adjusted configuration.

## Reproduce

- Intel Core Ultra 7 255HX, Windows x64, CPU-only. llama.cpp `b12774`, `-ngl 0 -c 2048 -np 1 -t 4 -tb 4 --jinja --no-prefill-assistant`, two unscored warmups per lane. Core 0.2.2 PP-OCRv6, two OCR threads, no fallback. Index uses its Q8_0 projector, `--no-mmproj-offload`, thinking disabled. Temperature 0, 96 output-token cap. Sequential A/B, one request at a time. Combined Index weights: 1.674 GB; HY alone: 1.133 GB.
- SHA-256: HY-MT1.5-1.8B Q4_K_M `4383ac0c3c8e476de98ff979c2a3f069f8c4fb385e7860cf2d28da896cc477c7`; [Index 2B Q4_K_M](https://huggingface.co/IndexTeam/Index-Translate-2B-GGUF) `044b313d29342bd3b2c77cbb64023ca0d209bd9b3247763f9d162767ef2d746a`; [official Index Q8_0 projector](https://huggingface.co/IndexTeam/Index-Translate-2B-GGUF/blob/ea0ce7d/Index-Translate-2B.mmproj-Q8_0.gguf) `b100ca29aaf437461d0b22ada7492d5d2dfeaa15959e329c4267598ddebe446d`; Core `aa0d73710010274295c1074d83641b947857de276182e96bb39ba8456f46f1cf`.
- Use midpoint PNG crops at `crop=1000:200:140:520` from [authored playback fixtures](../band-gate/scenarios.json): steady ew-01, 03, 05, 07, 09, 11, 13, 15, 18, 20, 23, 28; all 30 one-second rapid cues; all 12 Chinese one-character cues. Add 12 synthetic controls below; randomize the same case IDs in both arms (Python seed `20261130`). No personal viewing footage.
- Send identical lossless pixels as BGRA to Core `ocrRecognizeBgra` and translate its returned text using the HY prompt (skip if raw OCR is empty). In the other lane, encode as lossless PNG and send its data URL with: `仅翻译图中视频字幕为{target}。忽略场景内的标志、商标、招牌、画面说明等非字幕文字。若没有字幕，只输出 NO_SUBTITLE。有字幕时只输出译文。` Measure from loaded frame to final reply, including encoding / IPC / inference, excluding file decoding, capture scheduling and UI rendering. Sample worker memory after each request via `GetProcessMemoryInfo`; p95 is nearest rank. GPU and on-screen latency were not measured.
- Controls: no-subtitle signs `NO PARKING` (middle), `ROOM 317` (left), `METRO NEWS` (right), `SILENT HARBOR` (centered subtitle styling); two text-free crops (color bars and busy overlay). Mixed sign/caption pairs: `SERVICE EXIT` / “Wait for me.”, `NORTH PIER` / “Don't look back.”, `LIVE 24` / “Go!”, `BAYSIDE` / “I can go.”, `OPEN 24 HOURS` / “You missed the last bus.”, `NO SWIMMING` / “I found it.” Vary sign x/y; center the subtitle below. No app UI or configuration change was involved. A single rater judged preservation of meaning and absence of unrelated scene text; small authored controls and repeated lines limit generalization.

