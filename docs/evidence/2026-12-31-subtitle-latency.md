# When an earlier subtitle helps

**Keep both clients' defaults.** In [#717](https://github.com/PeterShanxin/Meowcal-Sub/issues/717),
earlier confirmation and translation cut latency but exposed more misleading
text or flashes. Smaller changes gave inconsistent benefits across devices.

## Native playback

Each warm run used 27 authored English-to-Chinese cues with progressive
text, corrections, cuts, two lines, pauses and replay. Two start offsets
gave 54 appearances per row. Sub 2 used the Sub 1 script with moving
background dots removed. Compare settings within each client and device.
These stress tests cannot predict miss rates in films.

Both baselines used 250 ms capture settings. Sub 1 combined an overlay
notification, capture pacing, reuse of similar white text and early translation.
Sub 2 used a 125 ms interval, agreement checks on readings of the same frame
and early translation. Both still required confirmation and output checks.
These are combined effects.

From first source frame to overlay frame, **p50 / p95 / maximum in ms
(count)**. First requires a useful translation visible for 250 ms before
the cue ends. Final is the last usable complete translation, even if late.
Omissions and errors have no latency. Strict requires a final with 250 ms
left and no critical errors, misleading versions or flashes. A single
evaluator scored meaning. The 250 ms threshold approximates reading time.

| Client and device | Setting | First | Final | Strict / 54 |
| --- | --- | ---: | ---: | ---: |
| Sub 1 NUC | Baseline | 426 / 1251 / 1300 (42) | 425 / 1300 / 1485 (51) | 32 |
| Sub 1 NUC | Combined | 332 / 1185 / 1317 (45) | 332 / 1251 / 1317 (51) | 35 |
| Sub 1 Honor | Baseline | 585 / 1450 / 1593 (43) | 585 / 1593 / 1750 (51) | 36 |
| Sub 1 Honor | Combined | 384 / 1345 / 1412 (45) | 392 / 1412 / 1592 (52) | 37 |
| Sub 2 NUC | Baseline | 530 / 1350 / 1485 (42) | 533 / 1485 / 1585 (48) | 34 |
| Sub 2 NUC | Combined | 226 / 1084 / 1184 (46) | 233 / 1184 / 1335 (50) | 36 |
| Sub 2 Honor | Baseline | 678 / 1642 / 1685 (39) | 667 / 1685 / 1892 (47) | 34 |
| Sub 2 Honor | Combined | 317 / 1292 / 1321 (47) | 331 / 1321 / 1518 (52) | 39 |

Each cell below compares baseline → combined. A miss has no full translation.
Errors count wrong finals. Misleading versions count affected cues. Rewrites
exclude simple appends. Flashes count versions replaced within 250 ms.
The last column gives timely usable finals per minute.

| Client and device | Misses | Errors | Misleading | Rewrites | Flashes | Timely/min |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Sub 1 NUC | 0 → 0 | 3 → 3 | 10 → 10 | 18 → 18 | 1 → 3 | 18.2 → 19.5 |
| Sub 1 Honor | 0 → 0 | 3 → 2 | 8 → 8 | 18 → 17 | 0 → 0 | 18.7 → 19.5 |
| Sub 2 NUC | 2 → 0 | 4 → 4 | 8 → 10 | 12 → 18 | 0 → 0 | 18.2 → 20.0 |
| Sub 2 Honor | 2 → 0 | 5 → 2 | 6 → 8 | 11 → 16 | 0 → 0 | 16.9 → 20.4 |

Sub 2 improved first latency on both machines at all 39 positions with
four usable observations. Within-device pairs saved about 125 ms on average
in confirmation alone. Old text over the next cue fell
from 20.4 to 9.1 seconds on NUC and 26.3 to 12.4 on Honor. With the dots
restored for one 27-cue pass, outputs on empty backgrounds rose from 3 to 13
on NUC and 2 to 15 on Honor.

Application process group averages use whole-machine CPU and the busiest
sampled GPU engine. GPU counters do not measure NPU use. Memory is peak
sampled private MiB.

| Client and device | CPU % | GPU % | MiB |
| --- | ---: | ---: | ---: |
| Sub 1 NUC | 5.25 → 5.59 | 3.34 → 3.13 | 2044 → 2040 |
| Sub 1 Honor | 6.28 → 6.45 | 13.33 → 13.23 | 671 → 729 |
| Sub 2 NUC | 0.55 → 0.78 | 2.88 → 2.90 | 1922 → 1911 |
| Sub 2 Honor | 1.42 → 2.00 | 10.74 → 12.05 | 502 → 510 |

## What ruled out a default change

- **Sub 1, notify the overlay when a translation is ready.** On a separate
  two-pass mixed replay, strict results stayed at 34/54 on NUC and moved
  from 34 to 35 on Honor. Only 15 of 41 comparable first results improved
  on both devices.
- **Sub 2, advance just the first recheck to 125 ms.** Strict results rose
  from 26 to 31 of 54 on NUC. Honor gained four and lost four, staying at
  30. Useful display time increased by 1.0 second there, while wrong or
  misleading text occupied 4.1 more seconds.
- **Stream a checked clause.** On 12 long Sub 2 cues, Honor's GPU gave six
  early readable previews and four flashes. The paired median first result
  improved 103 ms while the final regressed 42 ms. On NUC's GPU, none of
  ten previews lasted 250 ms. This direct GPU test cannot establish NPU behavior.
- **Translate growing input.** Repeated translation produced misleading
  intermediate output for 11 of 22 append-only cases across both machines'
  CPU and GPU tests. Bounding retranslation still left two. These are model outputs.
  Prefix reuse saved little on NUC GPU. Raising the visual change threshold
  on NUC Sub 2 saved at most 2 ms at the median across 356 ordinary cue
  appearances and required more captures. Rechecking the five groups affected
  by background load left the timing conclusion unchanged.

## Reproduction scope

Isolated release-mode checkout builds used Sub 1
[e8809a05](https://github.com/PeterShanxin/Meowcal-Sub/commit/e8809a05eddd1ecedc8680539f25cfdd00c8ab1e)
and Sub 2
[293e81d2](https://github.com/PeterShanxin/Meowcal-Sub-2/commit/293e81d2fbcef5b0c4c9695919ee6ea26504b3ec)
screen fallback, Core 0.3.9 and HY-MT1.5-1.8B-Q4_K_M. Automatic
translation selected Vulkan on NUC and Hexagon on Honor. Sub 1 used
built-in PP-OCRv6 and Sub 2 used Windows OCR.
The two machines ran 63 matched display sessions each, covering 1,249
cue appearances per machine across all comparisons. The playback tables
use the original-brightness runs (h01 and h02) at 44 and 117 ms offsets
in Sub 1, 53 and 117 ms in Sub 2. Honor runs were
restarted with an internal-panel check after a display placement error.
Cold starts and initial setup attempts are excluded.

- NUC, Windows 11 x64 26300.10253, Core Ultra 7 255HX, 31.3 GiB,
  RTX 5060 Laptop driver 32.0.16.2140, Vulkan, 2560 × 1440 at 125%.
- Honor, Windows 11 ARM64 26300, Snapdragon X Elite X1E80100,
  Hexagon v73 with GenieX 0.12.1, 3120 × 2080 at 200%. The
  [device record](2026-12-28-snapdragon-translation.md) lists 32 GiB,
  Hexagon driver 30.0.215.0 and Adreno X1-85 driver 31.0.148.0.
  The replay did not capture driver versions again.

Core API 1 allows one outstanding request per process and rejects streaming.
A separate llama.cpp b10155 GPU connection measured 75 requests per mode with
matched inputs and seeds. All final strings matched within each device.
These timings exclude capture, recognition, queueing and display. First
text may be a fragment. Values are p50 / p95 / maximum in ms.

| GPU | Stream prefill | First text | Decode | Stream complete | Whole reply |
| --- | ---: | ---: | ---: | ---: | ---: |
| NUC Vulkan | 14.4 / 18.2 / 26.3 | 19.5 / 29.3 / 36.7 | 36.5 / 75.4 / 103.3 | 57.2 / 101.8 / 128.6 | 59.7 / 103.1 / 130.3 |
| Honor OpenCL | 186.8 / 202.1 / 272.3 | 191.6 / 207.5 / 279.1 | 352.2 / 666.4 / 1033.6 | 546.8 / 874.7 / 1226.8 | 519.2 / 837.3 / 1188.3 |

**Reopen** when a streaming translation model, incremental inference with
safe revision handling, or steadier recognition changes the trade-off.
Repeat on fresh material and both devices. Require earlier readable text,
stable final latency including p95, and no material regression in errors,
misses, stale text, flashes or resource use. Preserve session isolation,
validation and the versioned Core contract.
