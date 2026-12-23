# ARM64 detector experiment with one cached input size

[Issue #623](https://github.com/PeterShanxin/Meowcal-Sub/issues/623) asks how
to reduce the cost of finding text without changing what the reader sees.
The NPU helped when the subtitle area stayed the same size. Across all 120
reads, including the first read and changes to the area, OCR p95 moved from
53.96 to 52.72 ms. Keep RTen as the default. The application has no setting
for this experiment.

## Scope and inputs

This was a Windows ARM64 release build of an instrumented Core 0.3.6 checkout
based on `4335aab4a363f12481744f932977dc3f987f3937`. The prototype had local
changes. Both arms used the same executable, SHA-256
`44db9a82b9388b178bf495ef8e9947179513959ce2fd0b333fe31a4b12fd5d76`.
The [routing replay](../../evals/ocr-readers/detector_route.rs) checks its
decisions offline. It does not run inference or reproduce native timings.

- Windows build 26300, Snapdragon X Elite X1E80100, 32 GiB RAM, Adreno X1-85
  driver 31.0.148.0, Hexagon driver 30.0.215.0. No desktop capture, scaling,
  app profile or reader selection UI. Core ran PP-OCRv6 with four threads.
- One area from the authored [rapid-dialogue-30s fixture](../../evals/native-playback/make-fixture.ps1).
  For each of the 120 frames at 250 ms intervals, take the bottom 150 rows of
  the 1280 by 210 BGRA band. Center a 1024-pixel crop horizontally. For cues
  3, 11, 19 and 27, use widths 1056, 1120, 1056 and 1152 respectively for
  one second each. The two arms used identical frame digests, thresholds,
  preprocessing and recognition. Each cue lasts one second.
- Start a fresh OCR process for each arm. Run RTen first, then the optional
  detector (h12). The full sequence was CPU, h12 and an
  early-preparation variant, then those three in reverse order for the first
  five seconds. The paired rows compare only CPU and h12.
- One warm GPU translator served both orders. Its ready call took 8563 ms,
  then one warm-up took 393 ms. It ran HY-MT1.5-1.8B-Q4_K_M on the reference
  lines, starting 40 ms after each cue or at least 160 ms after the previous
  request ended, whichever came later. This measures contention. The requests
  did not consume OCR output. There was no translation overlay.

## Which reads used the NPU

The prototype used a single local QNN context for a 1024 by 150 source and
a 1024 by 160 tensor. The first frame and every change of area went to RTen.
A new session could request background preparation once the translator was
free with more than 160 ms until its next request. External GPU compute and
3D activity also had to be at most 3% and 5%. Both limits held at every
eligible dispatch. RTen served reads during preparation.

Preparation began 757 ms into the clip. The first NPU result arrived at
1530 ms. The helper read one context and ran one internal warm-up. We counted
94 completed QNN inferences with matching OCR responses, excluding that
warm-up. Of those, 35 overlapped a translation request. All 16 wider frames
used RTen. On return to the original size, RTen served the first frame.
The second frame reused the same context. Moving preparation to the first frame saved only three more
CPU reads and did not improve first-cue accuracy.

## Paired measurements

Times are median / nearest-rank p95 / maximum in milliseconds. The detector
timer sits inside Core. OCR measures the entire BGRA request and reply. The
scheduled time also includes delay before dispatch. Steady frames exclude
the first two seconds and the full seconds of expansion and return.

| Main run | Count per arm | RTen | h12 |
| --- | ---: | ---: | ---: |
| Detector | 120 | 33.19 / 40.23 / 60.11 | 7.87 / 38.63 / 44.01 |
| OCR | 120 | 46.83 / 53.96 / 73.32 | 21.13 / 52.72 / 67.41 |
| Scheduled frame to reply | 120 | 54.13 / 61.44 / 81.03 | 28.43 / 60.02 / 74.17 |
| Steady detector | 80 | 32.89 / 37.11 / 45.99 | 7.69 / 8.91 / 13.19 |
| Steady OCR | 80 | 46.42 / 51.85 / 62.63 | 20.11 / 24.67 / 39.75 |
| First reply after changing area | 8 | 56.32 / 61.90 / 61.90 | 56.75 / 59.25 / 59.25 |
| GPU translation request | 30 | 372.66 / 810.07 / 940.72 | 382.46 / 824.18 / 888.75 |

OCR initialization took 54.01 and 50.78 ms. Launch to first nonempty result
took 111.04 and 104.91 ms. The first expansion returned the correct cue in
59.09 and 52.14 ms. Neither arm exceeded the 250 ms frame interval. All 80
steady OCR reads were faster with h12.

The two arms returned identical text on every frame. Both matched the
reference exactly on 100/120 frames and within the cue window on 26/30 cues.
Cues 1, 17, 22 and 27 had spacing errors throughout. Ignoring spaces, all
120 frames matched. No frame was empty or repeated the previous cue.
Box counts agreed. The largest edge shift was one pixel on 12 frames and
two pixels on four. There were no independently annotated box coordinates.

The reference translations agreed and all 30 returned within one second.
The translator evaluated different numbers of prompt tokens on ten pairs.
For the other 20, translation p95 was 605.16 vs 758.69 ms. In reverse order
h12 served 10/20 reads on the NPU. OCR took 47.64 / 67.41 / 69.50 ms on CPU
and 34.84 / 54.25 / 54.96 ms with h12. Translation took 346.89 / 411.75 /
411.75 vs 388.56 / 771.13 / 771.13 ms for only five calls per arm. Starting
thermal conditions differed by up to 1.9 °C on the two passive zones in the
main pair, outside the planned 1.5 °C match. No passive limit or throttle
reason was reported. These samples cannot rule out a translation regression.

The peak sampled sum of OCR working sets was 111.69 vs 170.32 MiB. The
corresponding private byte peaks were 72.59 vs 100.70 MiB. Each sum uses
one sampling instant. Shared pages can count twice. These figures exclude
the translator and do not measure accelerator memory.

## Recheck the evidence

The [paired rows](2026-12-23-arm64-detector.csv) use zero-based frame numbers.
Divide by four and round down to index the authored cues from zero. Each
pair shares the exact-text verdict. The edge column gives the largest raw
box displacement in pixels. Translation times and prompt counts occur only
on the first row of each cue. Times ending in `_us` are rounded microseconds.

The h12 input columns record translator activity and time to its next planned
request. The ready marker identifies the first successful preparation poll.
The replay consumes this marker as an input. It checks startup, changes of
size, the CPU route during preparation and reuse against the recorded routes.
The `prepare` row itself uses RTen. The other tests exercise disconnection,
failure, timeout, cancellation and separate session ownership with channels.

Run from the repository root with a Rust compiler and Python 3. The test
executable is independent of the Core and app build graphs.

```powershell
$test = Join-Path $env:TEMP "detector-$([guid]::NewGuid()).exe"
rustc --edition=2021 --test evals/ocr-readers/detector_route.rs -o $test
if ($LASTEXITCODE -eq 0) { & $test }
```

```python
import csv, math, statistics
with open("docs/evidence/2026-12-23-arm64-detector.csv", encoding="ascii") as f:
    pairs = list(csv.DictReader(f))
for run in ("main", "reverse"):
    rows = [r for r in pairs if r["run"] == run]
    print(run, len(rows), "hits", sum(r["route"] == "qnn" for r in rows))
    for part in ("all", "steady"):
        subset = [r for r in rows if part == "all" or
                  int(r["frame"]) // 4 not in (0, 1, 2, 3, 10, 11, 18, 19, 26, 27)]
        for arm in ("cpu", "h12"):
            for metric in ("det", "ocr", "done", "mt"):
                key = f"{arm}_{metric}_us"
                values = sorted(int(r[key]) / 1000 for r in subset if r[key])
                print(part, key, len(values), statistics.median(values),
                      values[math.ceil(len(values) * .95) - 1], max(values))
```

## Before any product change

- The [embedded detector](../../core/models/ppocr/README.md) is Apache-2.0.
  Windows ML supplied the QNN provider. The prototype read a 5,768,043-byte
  context compiled locally from that detector.
  The provider reported it compatible but suboptimal. The model license
  alone does not establish redistribution rights for provider binaries or
  generated contexts. No such artifacts ship here. Review those terms,
  [device compatibility](https://learn.microsoft.com/en-us/windows/ai/new-windows-ml/model-compilation)
  and the [Core runtime decision](../adr/0007-embedded-pp-ocr-recognizer.md)
  before choosing a deployment path.
- Require opt-in, supported Windows ARM64 hardware, verified runtime, model,
  driver and context identity. Keep CPU available without downloads or
  synchronous compilation. Give each session its own preparation signal and
  worker lifetime. The prototype used a process-wide signal.
- With cache reads disabled in a separate process, all three reads returned
  the CPU text. Each measured OCR process released its helper on exit.
  A stalled ready worker could add a 60 ms wait before fallback. Test actual
  hangs during translation, multiple instances, in-process restarts and an
  8 GiB machine. Channel tests cannot establish these properties.
- Repeat full runs in both orders with matched translation cache state.
  Check small and moving text, other languages and several areas. Capture
  visible translations on an isolated native desktop after automatic
  detection, manual changes and expansion. Check missing and duplicate
  lines through the real subtitle pipeline.
