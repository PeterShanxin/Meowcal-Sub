# Windows x64 startup and live subtitles

The NUC comparison uses three versions of Meowcal Sub 1. All three load
**official Core 0.3.5**. The [separate Core measurements](2026-12-18-nuc-core.md)
cover changes that would require a future Core release and a new consumer pin.

| Build | Tested Git commit | Purpose |
|---|---|---|
| A | `b9db5ac12853e15c28c80e0ecf2dd47997026d91` | Before the original app changes |
| B | `c8e0e32182fa5c2c1348808964af15bdd7e40b16` | App changes from the [first ARM64 report](2026-12-17-startup-and-capture.md) |
| C | `71030b437d65971f79f446c0c5c17c2501411ce9` | Follow-up on the NUC and a second native ARM64 run |

The timing tables end at **C**. The validation build at
`079ce0a6c8dd5488f9e0a028d1cce87b82d9d84c` adds shutdown, listener and cancellation
fixes and separates window stability sampling from window
presentation. It has its own correctness check below. Its single
launches do not extend the paired performance series. Measurements
took place on 17–19 December 2026, local time.

## Before and after

With the same installed GPU engine, the direct NUC comparison
saved about 146 ms opening the picker and 481 ms reaching
the first translation in a saved area. A new line reached
the app 287 ms sooner. Most of the CPU reduction on a held
line came in A → B. B → C saved another 13.7 MiB in the app
during capture. The short peak when the model loads went up.

Each column is a separate head-to-head run. The last fraction
counts matched observations with a lower result. Percentages
use unrounded medians. One CPU core busy for a second costs
1,000 ms/s. Tree includes the app and all its child processes.
Memory is resident private memory.

| Median | NUC A → B | NUC B → C | NUC A → C |
|---|---:|---:|---:|
| Open Home picker (ms) | 595 → 580 (-2.6%) · 13/20 | 482 → 422 (-12.4%) · 20/20 | 575 → 428 (-25.4%) · 20/20 |
| Launch to first translation (ms) | 4,002 → 3,830 (-4.3%) · 12/12 | 3,850 → 3,539 (-8.1%) · 12/12 | 4,141 → 3,660 (-11.6%) · 12/12 |
| Warm restart to first result (ms) | 579 → 504 (-13.0%) · 8/8 | 507 → 358 (-29.4%) · 8/8 | 590 → 357 (-39.4%) · 8/8 |
| Changed line to translation (ms) | 674 → 611 (-9.2%) · 19/30 | 574 → 402 (-30.0%) · 30/30 | 645 → 358 (-44.5%) · 30/30 |
| Blank to clear (ms) | 953 → 883 (-7.4%) · 16/20 | 850 → 683 (-19.7%) · 19/20 | 958 → 681 (-28.9%) · 20/20 |
| Held line, app memory (MiB) | 70.0 → 56.2 (-19.6%) · 8/8 | 56.0 → 42.3 (-24.4%) · 8/8 | 69.9 → 42.6 (-39.1%) · 8/8 |
| Held line, tree memory (MiB) | 352.0 → 338.5 (-3.9%) · 8/8 | 339.2 → 326.4 (-3.8%) · 8/8 | 353.4 → 325.0 (-8.0%) · 8/8 |
| Held line, tree CPU (ms/s) | 1,277 → 302 (-76.4%) · 8/8 | 301 → 298 (-1.0%) · 5/8 | 1,285 → 302 (-76.5%) · 8/8 |
| Changing cards, tree CPU (ms/s) | 1,258 → 1,078 (-14.3%) · 6/10 | 935 → 629 (-32.7%) · 10/10 | 1,266 → 651 (-48.5%) · 10/10 |

The benefit depends on the image. The changing cards repeat
pixels. Against B, C used 4.1% more CPU with 64 rotating colors
and 5.1% more with one line per second in a video. See the
[moving backgrounds](#when-the-background-keeps-changing) and
[video](#one-new-line-every-second) below.

### NUC distributions

| Comparison | Measure | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| NUC A → B | Open Home picker, ms | 594.9 / 605.2 / 617.9 | 579.5 / 604.2 / 611.7 | 13/20 |
| NUC A → B | Launch to first translation, ms | 4001.6 / 4104.4 / 4104.4 | 3829.6 / 3878.0 / 3878.0 | 12/12 |
| NUC A → B | Warm restart to first result, ms | 579.2 / 603.8 / 603.8 | 504.1 / 525.9 / 525.9 | 8/8 |
| NUC A → B | Changed line to translation, ms | 673.7 / 820.4 / 882.5 | 611.5 / 850.7 / 867.1 | 19/30 |
| NUC A → B | Blank to clear, ms | 953.2 / 1022.3 / 1067.5 | 882.9 / 979.2 / 991.9 | 16/20 |
| NUC A → B | Held line, app memory, MiB | 70.0 / 70.4 / 70.4 | 56.2 / 56.5 / 56.5 | 8/8 |
| NUC A → B | Held line, tree memory, MiB | 352.0 / 355.1 / 355.1 | 338.5 / 342.2 / 342.2 | 8/8 |
| NUC A → B | Held line, tree CPU, ms/s | 1277.1 / 1309.4 / 1309.4 | 301.6 / 312.5 / 312.5 | 8/8 |
| NUC A → B | Changing cards, tree CPU, ms/s | 1258.2 / 1295.9 / 1295.9 | 1078.2 / 1313.6 / 1313.6 | 6/10 |
| NUC B → C | Open Home picker, ms | 482.3 / 495.3 / 497.7 | 422.4 / 430.7 / 457.7 | 20/20 |
| NUC B → C | Launch to first translation, ms | 3850.2 / 3882.3 / 3882.3 | 3538.9 / 3644.1 / 3644.1 | 12/12 |
| NUC B → C | Warm restart to first result, ms | 506.7 / 526.3 / 526.3 | 357.6 / 391.4 / 391.4 | 8/8 |
| NUC B → C | Changed line to translation, ms | 573.9 / 851.8 / 896.9 | 401.9 / 541.1 / 541.3 | 30/30 |
| NUC B → C | Blank to clear, ms | 849.7 / 988.8 / 1009.2 | 682.6 / 790.3 / 804.8 | 19/20 |
| NUC B → C | Held line, app memory, MiB | 56.0 / 57.0 / 57.0 | 42.3 / 42.8 / 42.8 | 8/8 |
| NUC B → C | Held line, tree memory, MiB | 339.2 / 341.8 / 341.8 | 326.4 / 329.7 / 329.7 | 8/8 |
| NUC B → C | Held line, tree CPU, ms/s | 301.0 / 315.9 / 315.9 | 297.9 / 315.2 / 315.2 | 5/8 |
| NUC B → C | Changing cards, tree CPU, ms/s | 934.5 / 1320.2 / 1320.2 | 629.1 / 733.3 / 733.3 | 10/10 |
| NUC A → C | Open Home picker, ms | 574.6 / 590.6 / 598.9 | 428.4 / 449.9 / 450.7 | 20/20 |
| NUC A → C | Launch to first translation, ms | 4141.1 / 4213.2 / 4213.2 | 3660.3 / 3814.4 / 3814.4 | 12/12 |
| NUC A → C | Warm restart to first result, ms | 589.8 / 621.3 / 621.3 | 357.2 / 371.0 / 371.0 | 8/8 |
| NUC A → C | Changed line to translation, ms | 644.6 / 834.6 / 863.5 | 358.0 / 494.9 / 497.4 | 30/30 |
| NUC A → C | Blank to clear, ms | 958.2 / 1018.0 / 1082.4 | 681.1 / 755.1 / 773.2 | 20/20 |
| NUC A → C | Held line, app memory, MiB | 69.9 / 70.2 / 70.2 | 42.6 / 43.2 / 43.2 | 8/8 |
| NUC A → C | Held line, tree memory, MiB | 353.4 / 356.3 / 356.3 | 325.0 / 331.8 / 331.8 | 8/8 |
| NUC A → C | Held line, tree CPU, ms/s | 1285.3 / 1313.7 / 1313.7 | 301.8 / 308.7 / 308.7 | 8/8 |
| NUC A → C | Changing cards, tree CPU, ms/s | 1266.1 / 1358.0 / 1358.0 | 651.4 / 711.1 / 711.1 | 10/10 |

### Independent repeat on ARM64

Both laptop tests used a single display. The [original test](2026-12-17-startup-and-capture.md) used two displays. Do not compare their absolute times directly.

| Median | ARM CPU B → C | ARM NPU B → C |
|---|---:|---:|
| Open Home picker (ms) | 504 → 483 (-4.2%) · 20/20 | 511 → 482 (-5.7%) · 20/20 |
| Launch to first translation (ms) | 3,944 → 3,768 (-4.5%) · 12/12 | 4,607 → 4,468 (-3.0%) · 10/12 |
| Warm restart to first result (ms) | 499 → 346 (-30.6%) · 8/8 | 546 → 429 (-21.5%) · 8/8 |
| Changed line to translation (ms) | 586 → 416 (-29.0%) · 28/30 | 654 → 454 (-30.6%) · 28/30 |
| Blank to clear (ms) | 883 → 714 (-19.1%) · 19/20 | 889 → 711 (-20.0%) · 17/20 |
| Held line, app memory (MiB) | 44.6 → 31.0 (-30.5%) · 8/8 | 44.6 → 31.0 (-30.6%) · 8/8 |
| Held line, tree memory (MiB) | 1,732.5 → 1,717.4 (-0.9%) · 8/8 | 351.5 → 336.4 (-4.3%) · 8/8 |
| Held line, tree CPU (ms/s) | 181 → 168 (-7.3%) · 6/8 | 193 → 172 (-10.9%) · 7/8 |
| Changing cards, tree CPU (ms/s) | 937 → 805 (-14.0%) · 9/10 | 588 → 451 (-23.3%) · 8/10 |

| Comparison | Measure | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| ARM CPU B → C | Open Home picker, ms | 504.4 / 515.3 / 517.3 | 483.1 / 490.6 / 492.1 | 20/20 |
| ARM CPU B → C | Launch to first translation, ms | 3943.9 / 3998.7 / 3998.7 | 3767.9 / 3848.8 / 3848.8 | 12/12 |
| ARM CPU B → C | Warm restart to first result, ms | 499.1 / 565.1 / 565.1 | 346.5 / 426.9 / 426.9 | 8/8 |
| ARM CPU B → C | Changed line to translation, ms | 585.8 / 904.2 / 917.7 | 415.7 / 532.3 / 608.1 | 28/30 |
| ARM CPU B → C | Blank to clear, ms | 882.8 / 1017.6 / 1045.5 | 713.9 / 823.4 / 843.6 | 19/20 |
| ARM CPU B → C | Held line, app memory, MiB | 44.6 / 45.0 / 45.0 | 31.0 / 31.1 / 31.1 | 8/8 |
| ARM CPU B → C | Held line, tree memory, MiB | 1732.5 / 1736.8 / 1736.8 | 1717.4 / 1719.8 / 1719.8 | 8/8 |
| ARM CPU B → C | Held line, tree CPU, ms/s | 181.2 / 228.6 / 228.6 | 168.0 / 209.8 / 209.8 | 6/8 |
| ARM CPU B → C | Changing cards, tree CPU, ms/s | 936.9 / 1034.5 / 1034.5 | 805.4 / 852.1 / 852.1 | 9/10 |
| ARM NPU B → C | Open Home picker, ms | 510.8 / 525.8 / 526.2 | 481.5 / 497.1 / 504.0 | 20/20 |
| ARM NPU B → C | Launch to first translation, ms | 4606.6 / 5947.6 / 5947.6 | 4467.7 / 5371.1 / 5371.1 | 10/12 |
| ARM NPU B → C | Warm restart to first result, ms | 546.5 / 609.9 / 609.9 | 429.2 / 497.8 / 497.8 | 8/8 |
| ARM NPU B → C | Changed line to translation, ms | 653.5 / 923.8 / 967.3 | 453.7 / 579.3 / 583.2 | 28/30 |
| ARM NPU B → C | Blank to clear, ms | 888.6 / 1020.3 / 1027.1 | 711.1 / 828.3 / 843.3 | 17/20 |
| ARM NPU B → C | Held line, app memory, MiB | 44.6 / 45.0 / 45.0 | 31.0 / 31.1 / 31.1 | 8/8 |
| ARM NPU B → C | Held line, tree memory, MiB | 351.5 / 355.9 / 355.9 | 336.4 / 340.2 / 340.2 | 8/8 |
| ARM NPU B → C | Held line, tree CPU, ms/s | 193.3 / 220.9 / 220.9 | 172.3 / 203.2 / 203.2 | 7/8 |
| ARM NPU B → C | Changing cards, tree CPU, ms/s | 588.5 / 692.2 / 692.2 | 451.1 / 570.7 / 570.7 | 8/10 |

**Sampling.** Time the first usable picker, including the hit
test and two animation frames. A saved-area launch uses Start
immediately. Warm restart uses the same process after Stop.
In each held run keep a greeting on the screen for 32 seconds.
The changing-card comparison shifts the first redraw inside
the capture period. Each of ten pairs contains three changes
and two clears. Those observations share process state. Match
redraw to event, not to the time the request was queued.

Use the [Home](2026-12-18-home.csv), [Start](2026-12-18-capture.csv),
[playback](2026-12-18-playback.csv), [change](2026-12-18-change.csv)
and [clear](2026-12-18-clear.csv) records. For NUC A → B, B → C and
A → C select `nuc-port`, `nuc-next` and `nuc-total`. The two ARM64
runs are `arm-next` and `arm-htp`. Match `pair` and, for changes,
`transition` within `scenario=offset`. Use `panel_to_event_ms`
for redraw to result. A lower `order` ran first. Warmups are
excluded. The earlier `arm-check` used `741bb2b7` and stays
separate.

## Reproduction

**NUC.** Windows 11 26300.10253, Intel Core Ultra 7 255HX, 20 logical
processors, 31.31 GiB RAM. Intel Graphics driver 32.0.101.8132 and
NVIDIA GeForce RTX 5060 Laptop GPU driver 32.0.16.2140. Native
`x86_64-pc-windows-msvc`, Rust 1.99.1, Node 24.22.2.

**ARM.** Windows 11 26300.10248, Snapdragon X Elite X1E80100, 12 logical
processors, 31.57 GiB RAM, Adreno X1-85 driver 31.0.148.0. Native
`aarch64-pc-windows-msvc`, Rust 1.98.1, Node 24.22.0. The new run
has a single active display. The earlier ARM64 report used a different
display layout and a provisioned NPU. Compare within a row only.

Both machines used WebView2 159.0.4402.55. Build the web assets separately
for each clean checkout, then build the app in release mode with the custom
protocol, tray enabled, one codegen unit, LTO and stripping off, incremental
compilation off. Use a separate development identifier and WebView2 profile.
Temporary timing marks and a completion channel were added only in the
benchmark copies. Check the restored sources against the originals.
These are checkout measurements. They exclude installer, first download,
first calibration and cold disk or reboot costs.

Verify [the Core lock](../../config/meowcal-core.lock.json) before staging
resources. Check the executable, license and metadata against the extracted
official files for every build. SHA-256 values follow.

| Host | Archive | Executable |
|---|---|---|
| NUC | `6fcf31e332d6eff5c2f2007973c10b5940d407acf7b6ca2f8c9b9111a50f1cfc` | `8c451bb62edf29f13871109005dcfad236758d502e9438650a15c0df8ae62650` |
| ARM | `e6655111d2e13a93c362d1b726ae282395148d131a10611108bf77a8b462ef9f` | `b00719703894f02bdf1369a8c6404c637c0834768bd5a171ca68f75c399a6a68` |

Complete setup in an isolated storage root on each host. Import verified
runtime and model assets, then run local calibration. Use **Automatic**,
built-in **PP-OCRv6**, subtitle mode, English to Simplified Chinese for
the regular controls. Check the backend in the results as well as the
saved selection. On the NUC the CPU and GPU trial times were 262 and
94 ms. The GPU won. The worker used Vulkan device 0 with GPU layers
enabled. With CPU forced it used zero GPU layers. The ARM installation
had the CPU and Adreno runtimes available. It selected CPU at 779 versus
1,429 ms. No NPU result from the earlier report was carried over.

Use AC power with battery saver off. Run benchmark builds and
measurements separately. Check for active Rust builds before
launching the app. See [other activity](#background-activity).
The local DesktopAwake replacement checks the input desktop, idle time,
monitor bounds, DPI and display power. It holds the display awake only
during a run. Both rigs exposed a single active primary at (0, 0),
2560 × 1440, 120 DPI (125%). The regular authored band on the NUC starts
at (1450, 1080) and measures 960 × 156 physical pixels. Check ownership
and hit tests before scoring. Keep the pointer away from overlay controls.

Use the block order in `launch-orders.csv` from the ARM reference
(bundle SHA-256 `3fda5cf7181e772a10716c22b61609087e37de238924acc86ae20c5bfdffb24e`).
Replace the earlier and later labels within each block. Run one instance
at a time. Seed 14 logs before each launch and keep the OS file cache.
Exclude the designated Pre and Tune warmups. Repeat in reverse order.
Match the pair and transition IDs. Keep the direct A → C results
separate from the B → C follow-up. Adding two medians across runs
would give a different answer.

**Reading the tables.** Unless marked otherwise, each entry gives the
median / nearest-rank 95th percentile / maximum. Lower counts the pairs
where the later value was smaller, with ties excluded from that count.
For fewer than 20 samples the 95th percentile equals the maximum.
Each offset has two orders. Changes within one launch share process state.
All data links below contain numeric measurements with build and case
labels. Text, pixels, credentials, profile paths and machine IDs stay out
of the published results.

## First reproduce A → B on the NUC

A launch starts at process creation. Visible records the native show
marker. Picker waits for the target button to pass a hit test, clicks it
in the real WebView, checks the menu and waits for two animation frames.
Warm reopens refresh in the same process. Each launch contributes one
initial and three warm observations. [Home samples](2026-12-18-home.csv).

| Comparison | Measure | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| NUC A → B | Visible, ms | 535.3 / 550.2 / 560.5 | 454.8 / 471.9 / 476.7 | 20/20 |
| NUC A → B | Picker, ms | 594.9 / 605.2 / 617.9 | 579.5 / 604.2 / 611.7 | 13/20 |
| NUC A → B | Reopen, ms | 16.9 / 39.6 / 46.3 | 16.8 / 41.6 / 48.7 | 30/60 |
| NUC A → B repeat | Visible, ms | 537.9 / 543.0 / 545.4 | 448.3 / 495.0 / 506.8 | 20/20 |
| NUC A → B repeat | Picker, ms | 567.5 / 574.5 / 575.4 | 479.9 / 522.3 / 537.8 | 20/20 |
| NUC A → B repeat | Reopen, ms | 16.6 / 17.0 / 17.2 | 16.6 / 16.9 / 17.0 | 27/60 |

Keep both Home series. The first gave a small, inconsistent picker
improvement despite 20 earlier shows. The repeat showed a larger gain.
The elapsed time after show varied enough that using window visibility
alone would overstate the first result.

| NUC A → B | Earlier | Later | Lower |
|---|---:|---:|---:|
| Start to first result, ms | 3447.5 / 3509.9 / 3509.9 | 3324.2 / 3433.4 / 3433.4 | 6/8 |
| Process to first result, saved area, ms | 4001.6 / 4104.4 / 4104.4 | 3829.6 / 3878.0 / 3878.0 | 12/12 |
| Restart to first result, ms | 579.2 / 603.8 / 603.8 | 504.1 / 525.9 / 525.9 | 8/8 |
| Change to translated event, ms | 680.1 / 761.4 / 761.4 | 518.7 / 808.7 / 808.7 | 10/12 |
| Blank to clear event, ms | 946.5 / 1065.9 / 1065.9 | 930.4 / 1011.7 / 1011.7 | 5/8 |
| App during capture, MiB | 69.8 / 69.9 / 69.9 | 55.8 / 56.0 / 56.0 | 8/8 |
| Tree after 32 s, MiB | 352.0 / 355.1 / 355.1 | 338.5 / 342.2 / 342.2 | 8/8 |
| Tree 22 s after Stop, MiB | 279.8 / 320.4 / 320.4 | 318.0 / 322.0 / 322.0 | 3/8 |
| Held tree CPU, ms/s | 1277.1 / 1309.4 / 1309.4 | 301.6 / 312.5 / 312.5 | 8/8 |
| Changing tree CPU, ms/s | 1243.1 / 1260.6 / 1260.6 | 1268.8 / 1313.0 / 1313.0 | 1/4 |

Static CPU time fell by 76%. The eight held runs made 1,348 and 263
recognition calls over 1,350 and 1,458 crops respectively. The four
changing runs still used about the same CPU time. Stop memory also
merits separate treatment. By 3.5 s after Stop, five A runs had lost
the large reader working set, versus zero B runs. The reader can
remain warm across Stop. The 22 s sample is sensitive to that state.

## Where B spent time

Add finer marks to B before choosing any further changes. The diagnostic
build had two start/restart runs, three changing runs and two each with
held and changing backgrounds. Its clock offset was sampled before and
after the block. The frame arrival stamp and the consumer run on separate
threads. Their relative clock error does not affect the queue wait
measured entirely inside the callback and consumer.

| Diagnostic interval, ms | Samples | Median / p95 / max |
|---|---:|---:|
| Allowed to show to first native show attempt | 9 | 35.17 / 40.99 / 40.99 |
| Graphics device creation | 11 | 130.08 / 133.31 / 133.31 |
| Capture item to WinRT conversion marker | 11 | 31.97 / 36.24 / 36.24 |
| Time in the frame queue | 658 | 163.98 / 242.22 / 247.43 |
| Time in the frame queue, changing cards only | 255 | 164.46 / 240.00 / 245.21 |

The queue often held a frame for nearly an entire capture period. In
the changing-card trace, 108 of 252 adjacent pairs had equal pixel
fingerprints. Earlier frames sometimes recurred after a different
one. Fingerprints were used for this diagnosis only. Production reuse
compares all bytes.

C starts a graphics device when the selected overlay opens. That work
needs neither a display handle nor pixels. Creating the capture item
still requires the matching Start and a current display. Use the
newest available frame, hold its handle during the copy and stage only
the selected rectangle. A stationary desktop may supply no new frame
when the selection moves. Keeping the full GPU frame available lets
the app copy the new rectangle in that case.

Hold up to two exact built-in readings under one 2 MiB pixel budget.
Each expires one second after the original request began. Keep feeding
observations to the subtitle tracker. On the first plausible unconfirmed
line, use the existing lower bound for the next check. During a blank,
distribute the remaining checks over the current cue's quiet interval.
The two-observation rule, elapsed quiet time and user rate bounds still
apply. An elapsed timer alone never emits a cue or clears one.

## How old was the sampled image?

Build each version with two extra timestamps. Record the Windows
frame time in the arrival callback and again when the consumer
takes the frame. Match by that timestamp. Verify the sequence is
non-decreasing. Check that Windows accepted the 50 ms minimum
update interval on both C launches. The app can still sample more
slowly. The production code tolerates a missing interval API.

Compare the Windows time with the consumer's wall clock after
measuring the offset at both ends. Queue time starts at the
callback, before the frame is published. It uses the same clock
as the consumer. A static image can legitimately be old.
These [four runs](2026-12-18-frame-age.csv) all used the changing
desktop panel. Each row gives the distribution across that launch's
samples. The timings include the extra marks.

| Run | App | Arrivals/s | Crops | Age, ms | Queue, ms |
|---|---|---:|---:|---:|---:|
| 1 | B | 9.7 | 79 | 171.55 / 235.07 / 237.98 | 177.14 / 240.84 / 244.01 |
| 2 | C | 18.1 | 84 | 25.72 / 50.63 / 61.68 | 30.30 / 57.01 / 63.64 |
| 3 | C | 17.9 | 84 | 27.01 / 60.30 / 62.83 | 30.16 / 61.63 / 64.01 |
| 4 | B | 9.9 | 81 | 169.10 / 234.85 / 239.91 | 174.93 / 238.62 / 245.22 |

**Use the queue column to compare the builds.** In these changing
panels the median fell from 175–177 ms to about 30 ms. The queue
measurements were all nonnegative. The age column subtracts a
Windows frame timestamp from the consumer timestamp. Clock offset
changed by 0.526 ms across the series, but that does not
bound the absolute error in the Windows timestamp. Of 328 age
differences, 15 were negative, down to -4.54 ms. The table
keeps those readings in the distribution. Do not use this column
as a direct measure of how long pixels have been visible on screen.

## Start, Stop and restart

Select the authored subtitle area on the live desktop. Use one cold
Start, Stop, another Start in the same process, then Stop again. Also
exercise the saved-area path as soon as the controls become usable.
Require a different session ID on restart, a single translation
worker and matching source and translation markers on the expected
backend. These endpoints are app events. They exclude any extra
delay before the translated pixels reach a physical display.
[Start and restart samples](2026-12-18-capture.csv).

| Comparison | Time, ms | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| NUC B → C | Process to saved first result | 3850.2 / 3882.3 / 3882.3 | 3538.9 / 3644.1 / 3644.1 | 12/12 |
| NUC B → C | Start to first result | 3313.7 / 3435.1 / 3435.1 | 3077.9 / 3095.0 / 3095.0 | 8/8 |
| NUC B → C | Running to first result | 514.2 / 532.1 / 532.1 | 271.9 / 284.6 / 284.6 | 8/8 |
| NUC B → C | Stop | 339.9 / 341.0 / 341.0 | 339.4 / 342.3 / 342.3 | 4/8 |
| NUC B → C | Warm restart | 506.7 / 526.3 / 526.3 | 357.6 / 391.4 / 391.4 | 8/8 |
| NUC A → C | Process to saved first result | 4141.1 / 4213.2 / 4213.2 | 3660.3 / 3814.4 / 3814.4 | 12/12 |
| NUC A → C | Start to first result | 3494.8 / 3550.7 / 3550.7 | 3155.2 / 3212.5 / 3212.5 | 8/8 |
| NUC A → C | Running to first result | 595.3 / 617.0 / 617.0 | 254.2 / 274.7 / 274.7 | 8/8 |
| NUC A → C | Stop | 340.4 / 342.3 / 342.3 | 340.0 / 343.0 / 343.0 | 4/8 |
| NUC A → C | Warm restart | 589.8 / 621.3 / 621.3 | 357.2 / 371.0 / 371.0 | 8/8 |
| ARM B → C | Process to saved first result | 3943.9 / 3998.7 / 3998.7 | 3767.9 / 3848.8 / 3848.8 | 12/12 |
| ARM B → C | Start to first result | 3374.0 / 3531.9 / 3531.9 | 3275.3 / 3417.9 / 3417.9 | 8/8 |
| ARM B → C | Running to first result | 523.8 / 544.5 / 544.5 | 390.0 / 417.4 / 417.4 | 8/8 |
| ARM B → C | Stop | 337.5 / 341.4 / 341.4 | 334.9 / 339.2 / 339.2 | 6/8 |
| ARM B → C | Warm restart | 499.1 / 565.1 / 565.1 | 346.5 / 426.9 / 426.9 | 8/8 |

Check the B → C split in the same eight regular NUC pairs. First to
second capture measures the distance between the first two starts.
The second sample alone does not guarantee acceptance.

| NUC B → C, ms | Earlier | Later | Lower |
|---|---:|---:|---:|
| Readiness call | 2711.48 / 2811.71 / 2811.71 | 2718.24 / 2733.31 / 2733.31 | 3/8 |
| Running to capture item | 147.24 / 154.13 / 154.13 | 16.86 / 18.57 / 18.57 | 8/8 |
| Item to capture start | 43.90 / 46.12 / 46.12 | 40.21 / 40.96 / 40.96 | 8/8 |
| First sample | 9.10 / 10.34 / 10.34 | 6.88 / 12.28 / 12.28 | 5/8 |
| First recognition | 74.07 / 80.69 / 80.69 | 72.26 / 81.08 / 81.08 | 5/8 |
| First to second sample | 256.51 / 265.71 / 265.71 | 128.81 / 134.34 / 134.34 | 8/8 |
| First model call | 43.31 / 44.63 / 44.63 | 50.18 / 68.84 / 68.84 | 0/8 |

Both Start paths benefited from having the graphics device ready
sooner and confirming the first line earlier. On the saved path,
the running-to-item median fell from 146.5 to 15.1 ms. The first
two samples went from 256.3 to 129.0 ms apart. The request to the
model itself went the other way on both paths. On the saved path it
rose from 43.3 to 47.7 ms, with C lower in just one of 12 pairs.
Readiness still took about 2.7 s. The official worker is the same
in every build here.

On ARM64 with CPU, regular Start improved in all eight pairs,
even though readiness took 2,780.8 versus 2,745.1 ms and the
first model call took 158.6 versus 145.6 ms. For saved areas,
C gave earlier first results in all 12 pairs. There the two
readiness medians were within 4 ms and the model medians within
3 ms of one another. See the full times above.

## Subtitle changes and clears

Use the original four pairs of changing cards, then repeat in ten
pairs with the first change shifted by 0, 50, 100, 150 or 200 ms
within a nominal 250 ms capture interval. Test both orders per offset.
Each launch has three text changes and two blanks after the first
translation. The fixture records a tick just before redrawing.
Measure tick to the next matching translation event, or to the first
no-subtitle event for a blank. Request-to-event times in the CSV
include the wait for the fixture to pick up the request. Require
exactly one visible match for each change and none during each blank.

[Changes](2026-12-18-change.csv) and [clears](2026-12-18-clear.csv)
share launch and transition IDs. The forced CPU series uses the same
official Core in a temporary configuration on the NUC. Check its
backend on every cue and verify the Automatic profile after restoring.
On ARM64 a temporary input desktop failure stopped the first CPU
offset block during pair two. Discard the whole block. Repeat from
the start after verifying the active desktop, power and display.

| Comparison | Time, ms | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| NUC B → C | Change, offsets | 573.9 / 851.8 / 896.9 | 401.9 / 541.1 / 541.3 | 30/30 |
| NUC B → C | Clear, offsets | 849.7 / 988.8 / 1009.2 | 682.6 / 790.3 / 804.8 | 19/20 |
| NUC B → C, CPU | Change, offsets | 779.4 / 989.4 / 1007.1 | 523.3 / 626.7 / 646.7 | 29/30 |
| NUC B → C, CPU | Clear, offsets | 1014.0 / 1085.3 / 1163.7 | 766.8 / 885.5 / 900.9 | 20/20 |
| ARM B → C | Change, offsets | 585.8 / 904.2 / 917.7 | 415.7 / 532.3 / 608.1 | 28/30 |
| ARM B → C | Clear, offsets | 882.8 / 1017.6 / 1045.5 | 713.9 / 823.4 / 843.6 | 19/20 |
| NUC B → C | Change, fixed | 575.5 / 805.8 / 805.8 | 319.3 / 478.6 / 478.6 | 11/12 |
| NUC B → C | Clear, fixed | 881.8 / 929.7 / 929.7 | 720.0 / 791.8 / 791.8 | 8/8 |
| NUC A → C | Change, fixed | 658.4 / 709.8 / 709.8 | 373.1 / 482.6 / 482.6 | 12/12 |
| NUC A → C | Clear, fixed | 984.1 / 1082.6 / 1082.6 | 668.6 / 756.3 / 756.3 | 8/8 |
| ARM B → C | Change, fixed | 562.5 / 723.2 / 723.2 | 442.8 / 562.1 / 562.1 | 11/12 |
| ARM B → C | Clear, fixed | 839.9 / 1048.8 / 1048.8 | 718.9 / 753.2 / 753.2 | 8/8 |

## Does launch order explain the difference?

Keep each launch together. For changing text and clears, average
the three changes or two clears within each launch before subtracting
C from B. For all other measures use one observation per launch.
The two center columns show median savings when B ran first and
when C ran first. Positive means C took less time or memory. These
are small blocks on the same machines. They describe order effects
without assuming independent samples within a launch.

| Host | Measure | B first | C first | Lower for C |
|---|---|---:|---:|---:|
| NUC | Show, ms | 64.7 | 58.2 | 20/20 |
| NUC | Picker, ms | 63.0 | 56.9 | 20/20 |
| NUC | Saved area, ms | 309.8 | 291.6 | 12/12 |
| NUC | Held app, MiB | 13.7 | 13.6 | 8/8 |
| NUC | Held CPU, ms/s | 8.4 | 1.3 | 5/8 |
| NUC | Text, ms | 192.9 | 221.3 | 10/10 |
| NUC | Clear, ms | 187.5 | 197.3 | 10/10 |
| NUC | Changing CPU, ms/s | 321.5 | 298.2 | 10/10 |
| NUC CPU | Text, ms | 280.2 | 333.8 | 10/10 |
| NUC CPU | Clear, ms | 301.1 | 268.5 | 10/10 |
| NUC CPU | Changing CPU, ms/s | 198.9 | 200.6 | 10/10 |
| ARM CPU | Show, ms | 68.3 | 65.8 | 20/20 |
| ARM CPU | Picker, ms | 21.4 | 16.5 | 20/20 |
| ARM CPU | Saved area, ms | 170.4 | 178.0 | 12/12 |
| ARM CPU | Held app, MiB | 13.9 | 13.6 | 8/8 |
| ARM CPU | Held CPU, ms/s | 38.0 | 0.2 | 6/8 |
| ARM CPU | Text, ms | 195.4 | 185.4 | 10/10 |
| ARM CPU | Clear, ms | 100.3 | 207.6 | 10/10 |
| ARM CPU | Changing CPU, ms/s | 91.6 | 154.1 | 9/10 |
| ARM NPU | Show, ms | 39.7 | 39.1 | 20/20 |
| ARM NPU | Picker, ms | 29.7 | 23.2 | 20/20 |
| ARM NPU | Saved area, ms | 149.5 | 166.4 | 10/12 |
| ARM NPU | Held app, MiB | 13.8 | 13.5 | 8/8 |
| ARM NPU | Held CPU, ms/s | 23.1 | 13.6 | 7/8 |
| ARM NPU | Text, ms | 217.3 | 196.2 | 10/10 |
| ARM NPU | Clear, ms | 149.3 | 159.6 | 10/10 |
| ARM NPU | Changing CPU, ms/s | 136.9 | 133.6 | 8/10 |

## Did the overlay reach the same result?

The Home event and the overlay run in separate WebViews. Use two
additional benchmark copies of B and C to check the overlay itself.
Watch changes to the real subtitle element in a separate NUC offset
block. Keep only the expected fixture codes (0 blank, 1 greeting A,
2 greeting B, 3 thanks), timestamps and frame counts. Verify one
sequence of A, B, blank, thanks, A, blank per launch.

For text, require the expected characters, the visible plate, the
text bounds inside both plate and viewport and at least half opacity
including ancestors. For a clear, require an empty subtitle element.
Check for two consecutive animation frames in a visible document and
record the second callback. This allows a drawing opportunity. It
cannot measure scanout or prove what a physical screen showed.

The first row starts at the translation request. Subsequent rows
start at the card's redraw mark. The **Home** time below was taken in
the same instrumented launches. The two WebViews can receive an event
in either order. Compare from the same start, without subtracting the
Home clock to estimate render cost. [Overlay checks](2026-12-18-visual.csv).

| Action | Endpoint, ms | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| First line | Home event | 3442.2 / 3563.5 / 3563.5 | 3233.2 / 3269.6 / 3269.6 | 10/10 |
| First line | Text changed | 3448.2 / 3569.0 / 3569.0 | 3239.7 / 3275.2 / 3275.2 | 10/10 |
| First line | Second eligible frame | 3452.4 / 3570.0 / 3570.0 | 3249.5 / 3284.7 / 3284.7 | 10/10 |
| First line | Text to frame | 7.1 / 10.2 / 10.2 | 9.5 / 11.3 / 11.3 | 3/10 |
| Changed line | Home event | 626.0 / 852.8 / 878.6 | 373.0 / 528.9 / 559.4 | 30/30 |
| Changed line | Text changed | 626.7 / 853.8 / 879.7 | 373.8 / 530.1 / 561.1 | 30/30 |
| Changed line | Second eligible frame | 632.0 / 868.6 / 894.2 | 399.5 / 538.1 / 564.5 | 30/30 |
| Changed line | Text to frame | 14.8 / 59.1 / 59.5 | 7.0 / 59.1 / 59.6 | 17/30 |
| Clear | Home event | 882.4 / 973.9 / 1005.9 | 681.5 / 772.0 / 788.6 | 20/20 |
| Clear | Text changed | 882.9 / 974.2 / 1006.2 | 681.9 / 772.5 / 788.8 | 20/20 |
| Clear | Second eligible frame | 887.8 / 983.6 / 1010.5 | 690.0 / 781.3 / 796.0 | 20/20 |
| Clear | Text to frame | 4.8 / 9.4 / 12.7 | 6.3 / 8.8 / 9.0 | 10/20 |

All 20 launches produced the expected order. All 80 lines and 40 clears passed both frame checks.

## ARM64 with the optional NPU

On the same laptop, verify every file of a separate local Hexagon
runtime against the [pinned list](../../core/config/snapdragon-htp.v1.json)
and the [notice](../../licenses/snapdragon/NOTICE.txt). This includes
the v73 image. Check the complete set of 14 regular files before and
after copying to a new test root. Import the same translation model.
Keep the earlier CPU profile separate. The Snapdragon NPU driver
reported 30.0.215.0.

Run a new Automatic calibration with official ARM64 Core 0.3.5.
It recorded CPU, GPU and NPU trials of 256, 750 and
328 ms and selected **NPU**. Both CPU and NPU met the
400 ms budget. The worker used 500 ms of summed CPU time in the
NPU trial versus 3,313 ms in the CPU trial. The
[selection rule](../../core/src/automatic.rs) considers that cost
before breaking ties on memory and latency.

The initial smoke run still used CPU. The test changed the cache
preference but retained a matching pair of earlier managed executable
and model paths. Those paths take precedence. Discard that smoke run,
point both managed paths at the verified copy, and confirm that both
remain in the test partition. Check the selection on disk,
confirm readiness and a translated greeting, then verify the
acceleration field on each result. Restore the previous test config
at the end of each group and recheck both saved profiles.

Use the same B and C app binaries, with no changes to capture or
display settings. This block is called `arm-htp` in the CSVs.

| ARM NPU, B → C | Earlier | Later | Lower |
|---|---:|---:|---:|
| Window visible, ms | 481.2 / 496.9 / 499.7 | 442.2 / 458.2 / 459.6 | 20/20 |
| Usable picker, ms | 510.8 / 525.8 / 526.2 | 481.5 / 497.1 / 504.0 | 20/20 |
| Home app CPU, ms | 218.8 / 312.5 / 328.1 | 203.1 / 281.2 / 281.2 | 13/20 |
| Readiness, ms | 3372.6 / 3711.6 / 3711.6 | 3395.2 / 3427.9 / 3427.9 | 3/8 |
| Start to first result, ms | 4071.9 / 4415.9 / 4415.9 | 3923.9 / 3964.3 / 3964.3 | 8/8 |
| Warm restart, ms | 546.5 / 609.9 / 609.9 | 429.2 / 497.8 / 497.8 | 8/8 |
| Process to saved result, ms | 4606.6 / 5947.6 / 5947.6 | 4467.7 / 5371.1 / 5371.1 | 10/12 |
| Change to event, ms | 693.0 / 900.6 / 900.6 | 500.6 / 606.5 / 606.5 | 12/12 |
| Blank to clear, ms | 920.9 / 949.0 / 949.0 | 670.9 / 844.6 / 844.6 | 8/8 |
| Offsets, change, ms | 653.5 / 923.8 / 967.3 | 453.7 / 579.3 / 583.2 | 28/30 |
| Offsets, clear, ms | 888.6 / 1020.3 / 1027.1 | 711.1 / 828.3 / 843.3 | 17/20 |
| Held app, MiB | 44.6 / 45.0 / 45.0 | 31.0 / 31.1 / 31.1 | 8/8 |
| Held tree, MiB | 351.5 / 355.9 / 355.9 | 336.4 / 340.2 / 340.2 | 8/8 |
| Held CPU, ms/s | 193.3 / 220.9 / 220.9 | 172.3 / 203.2 / 203.2 | 7/8 |
| Changing CPU, ms/s | 588.5 / 692.2 / 692.2 | 451.1 / 570.7 / 570.7 | 8/10 |
| Idle tree, MiB | 184.3 / 186.7 / 186.7 | 185.3 / 188.9 / 188.9 | 2/8 |

In the offset block, 28 of 30 changes and 17 of 20 clears arrived
sooner. The model took 119 versus 120 ms on the changed lines.
The earlier matching capture accounts for much of the improvement.
The app alone used **more** CPU, 26.8 → 37.0 ms/s. Core used
457.6 → 343.3 ms/s. With the other children included, CPU fell in
eight of the ten launch pairs.

The held app moved from 44.6 to 31.0 MiB on each ARM64 backend.
The process tree includes the local translation worker and is far
larger in the CPU runs. Neither that difference across backends nor
driver allocations outside the private working set measure an app
change. Use B and C with the same calibration.

| Comparison | Measure | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| ARM CPU | Core processes, MiB | 47.8 / 48.3 / 48.3 | 47.8 / 48.0 / 48.0 | 2/8 |
| ARM CPU | WebView2, MiB | 180.2 / 184.5 / 184.5 | 178.9 / 181.6 / 181.6 | 6/8 |
| ARM CPU | App, MiB | 44.6 / 45.0 / 45.0 | 31.0 / 31.1 / 31.1 | 8/8 |
| ARM CPU | Tree, MiB | 1732.5 / 1736.8 / 1736.8 | 1717.4 / 1719.8 / 1719.8 | 8/8 |
| ARM CPU | Tree commit, MiB | 1881.0 / 1886.6 / 1886.6 | 1866.0 / 1867.8 / 1867.8 | 8/8 |
| ARM NPU | Core processes, MiB | 47.8 / 48.2 / 48.2 | 47.8 / 47.9 / 47.9 | 2/8 |
| ARM NPU | WebView2, MiB | 177.1 / 181.2 / 181.2 | 175.2 / 179.0 / 179.0 | 5/8 |
| ARM NPU | App, MiB | 44.6 / 45.0 / 45.0 | 31.0 / 31.1 / 31.1 | 8/8 |
| ARM NPU | Tree, MiB | 351.5 / 355.9 / 355.9 | 336.4 / 340.2 / 340.2 | 8/8 |
| ARM NPU | Tree commit, MiB | 500.2 / 505.4 / 505.4 | 484.4 / 489.9 / 489.9 | 8/8 |

## When the background keeps changing

Keep the text sequence, size and position. Change only the background
to cycle through 64 dark colors at about 80 ms per step. This makes
exact pixel repeats rare. In the first four pairs, active recognition
requests rose from 5.21 to 5.34 per second. Tree CPU rose in all
four pairs. Median crop time fell and the median time per recognition
request barely moved.

Repeat with ten pairs per comparison, using both orders at each offset.
The series `nuc-motion` compares B with C and `nuc-motion-all` compares
A with C. Repeat on the laptop with the CPU and NPU profiles
separately (`arm-motion` and `arm-motion-htp`). The clock and
validity checks are the same as for the other offsets.

| Comparison | Measure | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| NUC B → C | Change, ms | 663.30 / 850.22 / 868.17 | 433.31 / 526.37 / 541.38 | 30/30 |
| NUC B → C | Clear, ms | 951.25 / 1036.60 / 1084.94 | 739.72 / 802.26 / 805.01 | 20/20 |
| NUC B → C | Reads / s | 5.10 / 5.26 / 5.26 | 5.25 / 5.37 / 5.37 | 1/10 |
| NUC B → C | Median OCR, ms | 83.14 / 87.55 / 87.55 | 85.92 / 87.16 / 87.16 | 4/10 |
| NUC B → C | Tree CPU, ms/s | 1312.46 / 1343.65 / 1343.65 | 1366.91 / 1419.69 / 1419.69 | 1/10 |
| NUC B → C | App CPU, ms/s | 27.96 / 35.18 / 35.18 | 27.34 / 38.94 / 38.94 | 6/10 |
| NUC B → C | Active app, MiB | 56.06 / 56.33 / 56.33 | 43.64 / 44.03 / 44.03 | 10/10 |
| NUC A → C | Change, ms | 641.75 / 851.42 / 864.31 | 434.50 / 527.83 / 542.77 | 30/30 |
| NUC A → C | Clear, ms | 953.61 / 1067.11 / 1084.16 | 728.19 / 824.54 / 831.37 | 20/20 |
| NUC A → C | Reads / s | 4.87 / 5.01 / 5.01 | 5.21 / 5.37 / 5.37 | 0/10 |
| NUC A → C | Median OCR, ms | 86.38 / 87.03 / 87.03 | 86.38 / 87.75 / 87.75 | 5/10 |
| NUC A → C | Tree CPU, ms/s | 1283.98 / 1325.82 / 1325.82 | 1362.90 / 1390.90 / 1390.90 | 0/10 |
| NUC A → C | App CPU, ms/s | 47.96 / 57.35 / 57.35 | 30.81 / 41.76 / 41.76 | 10/10 |
| NUC A → C | Active app, MiB | 70.00 / 70.12 / 70.12 | 43.83 / 43.98 / 43.98 | 10/10 |
| ARM CPU B → C | Change, ms | 669.64 / 950.92 / 952.36 | 431.34 / 689.44 / 747.64 | 30/30 |
| ARM CPU B → C | Clear, ms | 903.31 / 1111.35 / 1219.28 | 735.17 / 894.90 / 905.99 | 18/20 |
| ARM CPU B → C | Reads / s | 5.49 / 5.66 / 5.66 | 5.64 / 5.92 / 5.92 | 2/10 |
| ARM CPU B → C | Median OCR, ms | 71.31 / 131.72 / 131.72 | 71.93 / 108.01 / 108.01 | 4/10 |
| ARM CPU B → C | Tree CPU, ms/s | 1138.18 / 1186.77 / 1186.77 | 1165.80 / 1218.09 / 1218.09 | 1/10 |
| ARM CPU B → C | App CPU, ms/s | 29.06 / 70.90 / 70.90 | 30.99 / 58.98 / 58.98 | 5/10 |
| ARM CPU B → C | Active app, MiB | 44.59 / 45.10 / 45.10 | 32.18 / 32.70 / 32.70 | 10/10 |
| ARM NPU B → C | Change, ms | 687.91 / 934.89 / 947.63 | 497.77 / 634.80 / 641.36 | 30/30 |
| ARM NPU B → C | Clear, ms | 936.78 / 1046.12 / 1155.23 | 726.42 / 810.59 / 814.19 | 19/20 |
| ARM NPU B → C | Reads / s | 5.44 / 5.66 / 5.66 | 5.85 / 5.99 / 5.99 | 0/10 |
| ARM NPU B → C | Median OCR, ms | 71.70 / 84.04 / 84.04 | 71.85 / 76.21 / 76.21 | 7/10 |
| ARM NPU B → C | Tree CPU, ms/s | 802.20 / 871.11 / 871.11 | 838.91 / 891.30 / 891.30 | 2/10 |
| ARM NPU B → C | App CPU, ms/s | 26.35 / 53.04 / 53.04 | 29.90 / 53.52 / 53.52 | 3/10 |
| ARM NPU B → C | Active app, MiB | 44.78 / 45.09 / 45.09 | 32.15 / 32.27 / 32.27 | 10/10 |

## Recognition through translation

Run the [authored cases](../../evals/band-gate/README.md) at 1×
through native Windows capture, reading, subtitle admission and
translation on each machine. Check the width-preserving changes,
visible labels, rapid dialogue, pauses and a Chinese character.
Also play locally encoded H.264 versions of three scenes through
an offline WebView2 player. The video has subtitles burned into
the moving image. Use only authored inputs in this diagnostic
logging mode. The per-frame band log is separate from the app's
verbose log level. It does not by itself disable reading reuse.

A row below is one scene per build on one host, so differences
are descriptive. Here the fixture report uses each matching event's
`total_ms`, from the start of the capture linked to a cue to the
result. This includes confirmation when the queue keeps the
candidate's first capture. It excludes waiting for that capture.
The reported p95 uses linear interpolation. Use the
card-change tests above for the whole wait. The
[scene results](2026-12-18-band.csv) include admission and
translation misses, visible label counts, blank errors and
playback timing.

| Host | Scene | Cues | B, ms | C, ms | B CPU ms/s | C CPU ms/s |
|---|---|---:|---:|---:|---:|---:|
| NUC | Equal width | 30 | 370 / 442 / 463 | 298 / 365 / 371 | 1,331.4 | 1,367.0 |
| NUC | Visible labels | 5 | 355 / 370 / 370 | 295 / 309 / 312 | 1,396.3 | 1,372.3 |
| NUC | Rapid | 30 | 326 / 374 / 431 | 278 / 295 / 310 | 1,393.9 | 1,437.6 |
| NUC | Paused | 2 | 390 / 443 / 449 | 324 / 337 / 338 | 1,308.7 | 1,287.3 |
| NUC | One character | 12 | 294 / 394 / 404 | 254 / 278 / 279 | 1,235.0 | 1,350.0 |
| NUC | Video · Equal width | 30 | 464 / 516 / 539 | 370 / 481 / 493 | 1,703.7 | 1,706.7 |
| NUC | Video · One character | 12 | 308 / 377 / 387 | 263 / 285 / 293 | 1,318.7 | 1,358.3 |
| NUC | Video · Rapid | 30 | 347 / 378 / 396 | 278 / 296 / 308 | 1,394.7 | 1,495.0 |
| ARM | Equal width | 30 | 498 / 731 / 896 | 438 / 733 / 748 | 1,455.7 | 1,498.3 |
| ARM | Visible labels | 5 | 732 / 884 / 907 | 652 / 974 / 1,019 | 1,773.9 | 1,736.4 |
| ARM | Rapid | 30 | 398 / 520 / 551 | 376 / 527 / 534 | 2,849.0 | 2,853.6 |
| ARM | Paused | 2 | 844 / 1,136 / 1,168 | 510 / 521 / 522 | 1,073.6 | 1,076.9 |
| ARM | One character | 12 | 328 / 433 / 485 | 283 / 343 / 344 | 2,475.3 | 2,561.0 |
| ARM | Video · Equal width | 30 | 572 / 803 / 889 | 502 / 781 / 813 | 1,791.4 | 1,770.7 |
| ARM | Video · One character | 12 | 326 / 438 / 468 | 295 / 338 / 354 | 2,539.3 | 2,572.3 |
| ARM | Video · Rapid | 30 | 422 / 500 / 515 | 352 / 444 / 545 | 2,932.2 | 3,145.2 |

| Host | Build | Cues translated | Watermarks | Credits | Timer events | Blank errors | Unmatched |
|---|---|---:|---:|---:|---:|---:|---:|
| NUC | B | 151/151 | 1/1 | 4/4 | 0 | 0 | 0 |
| NUC | C | 151/151 | 1/1 | 4/4 | 0 | 0 | 0 |
| ARM | B | 151/151 | 1/1 | 4/4 | 0 | 0 | 0 |
| ARM | C | 151/151 | 1/1 | 4/4 | 0 | 0 | 0 |

A visible name or watermark counts as content. A clock made only of
digits does not require a translation. Attribute a late translation
to the capture that produced it. A matching source and an emitted
translation establish that the pipeline completed. They do not
grade the wording of the translation. No check here observes a
physical monitor or protected streaming video.

### Video clocks and slow cases

Read frame and drop counts from WebView2 after playback. The
callback count covers frames observed by the page. A callback can
miss the beginning and cannot prove presentation at the display.
Drift is the largest absolute difference between expected display
time and the media clock, measured from playback start. The last
two columns count scenes out of eight, including the five generated
directly in the player, in which C's delay was lower.

| Host | Reported | Dropped | Callbacks | Max drift, ms | Lower p50 | Lower p95 |
|---|---:|---:|---:|---:|---:|---:|
| NUC | 4860 → 4860 | 0 → 0 | 4857 → 4857 | 9.17 → 17.47 | 8 | 8 |
| ARM | 4860 → 4860 | 0 → 0 | 4857 → 4857 | 1.07 → 0.53 | 8 | 5 |

All eight ARM64 scenes had lower medians. In the visible-label
scene, however, the p95 rose from 884 to 974 ms. The p95 also
rose slightly in generated equal-width and rapid-dialogue scenes.
Each of the three encoded scenes had a lower p95. The small
number of events in a short scene limits conclusions about tails.

### One new line every second

Run the same 30-second rapid-dialogue video on the NUC without
writing the per-frame band log. Leave the app log level at Basic.
Start with one unscored playback per build. Use all six orders
of A, B and C twice for 12 blocks. Restart the app and the offline
WebView2 player for each run. The film is the authored H.264
fixture at 1×. The file SHA-256 is
`191bc1771a9fee598e6574c73c301cef829c3541074bb021266dccdafaee4e7e`.

Desktop input interrupted the initial series during its fifth
playback. Available memory then fell from about 18.5 to 7.6 GiB.
Keep the four complete launches as diagnostics. All 120 lines
arrived before the next cue. Their per-run medians in order
were A 626, B 622, C 390 and B 628 ms. Restart with three new
warmups and a complete set of 12 blocks so that every comparison
has all three versions under the new conditions.

For each second take the first frame callback whose media timestamp
reaches the cue, allowing 1 ms for rounding. Compare that frame's
expected display time with receipt of the translated event in Home.
This includes sampling and confirmation. A missing callback can
shift the start forward. A negative delay, extra result, changed
order or missing cue fails the check. Match every source in order
using lowercase English letters and digits. Require 30 distinct
cue IDs, 30 nonempty translations containing Han characters and
30 GPU results per run. This checks script and delivery. Wording
can vary. One second is the start of the next line.

Use the app's process tree during the playback interval, excluding
the separate player. Check creation times and include helpers
through their last observed counters. Identify the Core process
that already read the 1,133,080,512-byte model. It reads less
than one additional MiB during this interval. Check that the
other Core reads the equivalent of the request count times
1,280 × 140 × 4 bytes, within two frames. This second process
handles OCR. Divide its CPU time between counter samples by
requests in the playback window. Small differences at the two
window edges, including requests still running, affect that
per-request estimate. The worker column measures the separate
model process. Compare block by block and, for delay, also by
cue number. [Runs and individual event delays](2026-12-18-rapid.csv).

| App | Delivered | ≥1 s | Dropped frames | Counter misses | Reads | Captures | Max drift, ms |
|---|---:|---:|---:|---:|---:|---:|---:|
| A | 360 | 0 | 0 | 0 | 1970 | 1971 | 17.67 |
| B | 360 | 0 | 0 | 0 | 2044 | 2043 | 17.13 |
| C | 360 | 0 | 0 | 0 | 2152 | 2152 | 25.93 |

| Measure | A | B | C | C lower than B | C lower than A |
|---|---:|---:|---:|---:|---:|
| Individual cues, ms | 558.3 / 661.9 / 750.1 | 537.5 / 661.8 / 739.3 | 373.6 / 464.7 / 561.2 | 354/360 | 356/360 |
| Run median, ms | 558.2 / 577.2 / 577.2 | 536.5 / 573.3 / 573.3 | 373.9 / 407.9 / 407.9 | 12/12 | 12/12 |
| Run p95, ms | 660.0 / 687.7 / 687.7 | 652.0 / 688.1 / 688.1 | 463.7 / 482.1 / 482.1 | 12/12 | 12/12 |
| Reads in 30 s | 163.5 / 172.0 / 172.0 | 171.0 / 180.0 / 180.0 | 177.0 / 192.0 / 192.0 | 0/12 | 0/12 |
| App CPU, ms/s | 62.1 / 69.5 / 69.5 | 35.8 / 47.0 / 47.0 | 35.2 / 48.5 / 48.5 | 6/12 | 12/12 |
| OCR CPU, ms/s | 1064.4 / 1106.0 / 1106.0 | 1096.8 / 1138.2 / 1138.2 | 1160.6 / 1237.6 / 1237.6 | 1/12 | 1/12 |
| OCR CPU per request, ms | 194.4 / 209.8 / 209.8 | 190.7 / 210.4 / 210.4 | 197.7 / 208.9 / 208.9 | 7/12 | 6/12 |
| Model Core CPU, ms/s | 2.1 / 4.2 / 4.2 | 1.6 / 3.6 / 3.6 | 1.8 / 6.3 / 6.3 | 5/12 | 6/12 |
| Worker CPU, ms/s | 40.2 / 44.9 / 44.9 | 38.6 / 44.9 / 44.9 | 40.5 / 44.9 / 44.9 | 7/12 | 5/12 |
| WebView CPU, ms/s | 57.9 / 69.9 / 69.9 | 56.4 / 59.5 / 59.5 | 51.9 / 66.3 / 66.3 | 8/12 | 7/12 |
| Tree CPU, ms/s | 1230.4 / 1254.9 / 1254.9 | 1228.0 / 1264.5 / 1264.5 | 1290.2 / 1356.3 / 1356.3 | 0/12 | 1/12 |
| App private, MiB | 64.7 / 64.9 / 64.9 | 50.9 / 51.3 / 51.3 | 38.8 / 39.2 / 39.2 | 12/12 | 12/12 |
| Tree private, MiB | 376.7 / 384.4 / 384.4 | 361.0 / 363.8 / 363.8 | 350.1 / 358.8 / 358.8 | 12/12 | 12/12 |

A single playback contributes 30 related cue timings. The run
rows count the 12 matched playbacks. The following comparison
splits them by order, using the median of paired differences.
Positive values favor C.

| Builds | Savings | C later | C earlier |
|---|---|---:|---:|
| A → C | Run median, ms | 179.3 | 175.4 |
| A → C | Run p95, ms | 173.1 | 198.9 |
| A → C | CPU, ms/s | -77.2 | -56.4 |
| B → C | Run median, ms | 150.6 | 172.1 |
| B → C | Run p95, ms | 177.0 | 206.6 |
| B → C | CPU, ms/s | -42.7 | -39.7 |

Every version delivered all 360 lines within one second. C
improved both the median and the p95 in every block against
both controls. Compared with B, the longest observed wait
fell from 739 to 561 ms and the median app footprint fell
by 12 MiB. The median tree CPU rate rose by 5.1%. In all
12 blocks C made more OCR requests and used more tree CPU.
The reader used about 57 extra CPU ms/s by paired median in
either order. The small difference in CPU per request changed
sign with order. Counting requests is more informative here
than attributing the difference to a slower OCR operation.
Do not extend the savings on repeating cards to this clip.

With the [background checks](#background-activity), 3 of 36 launches raised a flag in 3 blocks. The figures above include all 36 launches.

Repeat the three versions once in the same order for each
affected block. Keep that second set separate in the CSV as
`nuc-rematch`. Each row includes the whole-host readings and
longest streak for each flag. All 270 additional
lines matched their sources in order. The table compares the
same blocks. Delay uses every line. CPU uses one value per launch.

| Build | Pass | Runs | Flags | ≥1 s | Host CPU, % | Cue, ms | CPU, ms/s | App, MiB |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| A | Original | 3 | 1 | 0 | 24.9 / 34.4 / 34.4 | 561.1 / 665.9 / 750.1 | 1240.6 / 1247.9 / 1247.9 | 64.7 / 64.8 / 64.8 |
| A | Repeat | 3 | 0 | 0 | 22.6 / 24.5 / 24.5 | 549.0 / 657.3 / 756.7 | 1214.5 / 1228.3 / 1228.3 | 64.9 / 64.9 / 64.9 |
| B | Original | 3 | 1 | 0 | 24.8 / 31.7 / 31.7 | 535.7 / 642.8 / 725.0 | 1215.2 / 1221.2 / 1221.2 | 50.8 / 51.1 / 51.1 |
| B | Repeat | 3 | 0 | 0 | 21.1 / 29.3 / 29.3 | 527.8 / 648.2 / 721.6 | 1241.5 / 1258.6 / 1258.6 | 51.0 / 51.1 / 51.1 |
| C | Original | 3 | 1 | 0 | 24.2 / 34.5 / 34.5 | 372.4 / 465.4 / 492.3 | 1299.9 / 1356.3 / 1356.3 | 39.1 / 39.2 / 39.2 |
| C | Repeat | 3 | 0 | 0 | 21.8 / 24.5 / 24.5 | 384.2 / 477.4 / 542.7 | 1292.3 / 1298.8 / 1298.8 | 38.8 / 39.0 / 39.0 |

None of the nine new launches crossed the load thresholds.
All 270 extra cues arrived within one second, with no dropped
video frames or missed counters. In each repeated block C again
had lower median and p95 delay and lower private app memory
than either control. It also used more tree CPU in all three.
The cost on rapid dialogue persisted without the load flags.

## Background activity

[Host readings](2026-12-18-load.csv) cover a 350 ms interval
before launch and the whole run. The second number includes
Meowcal itself. Other work on the same computer can affect
elapsed time. Only add CPU from the app's own process tree.
The media player and unrelated builds stay outside that sum.
Keep all valid observations, including slow ones.

For a sensitivity check require both launches in a pair to
have at most 10% host CPU just before launch. Average the
three changes or two clears per process first. Show a result
only when at least three pairs qualify.

| Comparison | Measure | Pairs | Earlier median | Later median |
|---|---|---:|---:|---:|
| NUC A → B | Open Home picker, ms | 14 | 595.9 | 579.5 |
| NUC A → B | Launch to first translation, ms | 10 | 4,001.6 | 3,826.3 |
| NUC A → B | Warm restart to first result, ms | 5 | 585.0 | 497.7 |
| NUC A → B | Changed line to translation, ms | 9 | 692.4 | 614.5 |
| NUC A → B | Blank to clear, ms | 9 | 951.5 | 882.7 |
| NUC A → B | Held line, app memory, MiB | 6 | 70.0 | 56.2 |
| NUC A → B | Held line, tree memory, MiB | 6 | 351.5 | 340.0 |
| NUC A → B | Held line, tree CPU, ms/s | 6 | 1,273.4 | 301.6 |
| NUC A → B | Changing cards, tree CPU, ms/s | 9 | 1,264.9 | 1,017.4 |
| NUC B → C | Open Home picker, ms | 15 | 483.0 | 423.3 |
| NUC B → C | Launch to first translation, ms | 7 | 3,850.5 | 3,561.2 |
| NUC B → C | Warm restart to first result, ms | 2 | — | — |
| NUC B → C | Changed line to translation, ms | 7 | 611.0 | 403.5 |
| NUC B → C | Blank to clear, ms | 7 | 875.4 | 687.7 |
| NUC B → C | Held line, app memory, MiB | 3 | 55.9 | 42.3 |
| NUC B → C | Held line, tree memory, MiB | 3 | 338.3 | 326.6 |
| NUC B → C | Held line, tree CPU, ms/s | 3 | 296.1 | 293.3 |
| NUC B → C | Changing cards, tree CPU, ms/s | 7 | 947.7 | 604.8 |
| NUC A → C | Open Home picker, ms | 10 | 571.0 | 427.4 |
| NUC A → C | Launch to first translation, ms | 10 | 4,141.1 | 3,660.3 |
| NUC A → C | Warm restart to first result, ms | 5 | 591.0 | 355.0 |
| NUC A → C | Changed line to translation, ms | 9 | 674.9 | 355.5 |
| NUC A → C | Blank to clear, ms | 9 | 938.2 | 675.7 |
| NUC A → C | Held line, app memory, MiB | 4 | 69.8 | 42.5 |
| NUC A → C | Held line, tree memory, MiB | 4 | 352.7 | 325.0 |
| NUC A → C | Held line, tree CPU, ms/s | 4 | 1,289.7 | 304.0 |
| NUC A → C | Changing cards, tree CPU, ms/s | 9 | 1,261.4 | 647.0 |

A separate one-second observer covered 296 of these 1,076
launches. On that subset, flag at least three consecutive
readings of 40% CPU or 90% GPU, a compiler or additional app,
Core or model process. Two of the initial peak checks reached
the CPU threshold. No other flag fired in this subset. Ignore
the three flags when `metered` is zero. The rapid-video series
has its own load flags and repeats. No other program was paused.

### Short-lived processes

The primary CPU measure subtracts the counters for the tree at two
endpoints. A child that has already exited may disappear from the sum.
Recompute each series over the same window with process identity and
creation time. For an exited process use its last available counter.
This still misses work between its final sample and exit, and a process
whose lifetime falls entirely between samples. [Sampling audit](2026-12-18-process.csv).

| Series | Launches | Samples | Changed set | Samples with misses | Max CPU difference, ms/s |
|---|---:|---:|---:|---:|---:|
| nuc-port | 44 | 14851 | 0 | 0 | 0.000 |
| nuc-next | 52 | 16731 | 0 | 0 | 0.000 |
| nuc-total | 44 | 14827 | 0 | 0 | 0.000 |
| nuc-cpu | 20 | 4913 | 0 | 0 | 0.000 |
| nuc-motion | 20 | 4851 | 0 | 0 | 0.000 |
| nuc-motion-all | 20 | 4921 | 0 | 0 | 0.000 |
| arm-check | 24 | 9959 | 0 | 0 | 0.000 |
| arm-next | 44 | 14908 | 0 | 0 | 0.000 |
| arm-htp | 44 | 14933 | 0 | 0 | 0.000 |
| arm-motion | 20 | 4895 | 0 | 0 | 0.000 |
| arm-motion-htp | 20 | 4944 | 0 | 0 | 0.000 |

## CPU and memory

Sample the app, both Core processes, WebView2 and the worker as a
tree. CPU is summed processor time in milliseconds per second. A
fully occupied logical processor contributes 1,000. Start the regular
CPU window 1.4 s after running and end it 100 ms before the end of
the active phase. Use a median over the final 1.2 s for active memory.
Private working set (MiB) excludes mapped shared pages. Driver and GPU
allocations can affect commit differently. A sampled peak is a lower
bound. Each row compares launch statistics, so a median crop time is
the median of the per-launch medians.

[Playback](2026-12-18-playback.csv) includes the held greeting,
changing cards, offset series and a continuously varying background.
[Resident memory](2026-12-18-resident.csv) follows an uninterrupted
hold and the wait after Stop. [Dense peak sampling](2026-12-18-peak.csv)
uses separate launches. Keep those peaks separate from active memory.

| Comparison | Measure | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| NUC B → C | Held app, MiB | 56.01 / 57.00 / 57.00 | 42.32 / 42.80 / 42.80 | 8/8 |
| NUC B → C | Held tree, MiB | 339.21 / 341.76 / 341.76 | 326.36 / 329.71 / 329.71 | 8/8 |
| NUC B → C | Held tree CPU, ms/s | 301.00 / 315.90 / 315.90 | 297.89 / 315.17 / 315.17 | 5/8 |
| NUC B → C | Changing tree CPU, ms/s | 1002.57 / 1152.22 / 1152.22 | 584.78 / 655.64 / 655.64 | 3/4 |
| NUC B → C | Median crop, ms | 1.06 / 1.07 / 1.07 | 0.43 / 0.44 / 0.44 | 4/4 |
| NUC A → C | Held app, MiB | 69.94 / 70.21 / 70.21 | 42.58 / 43.21 / 43.21 | 8/8 |
| NUC A → C | Held tree, MiB | 353.40 / 356.32 / 356.32 | 325.04 / 331.79 / 331.79 | 8/8 |
| NUC A → C | Held tree CPU, ms/s | 1285.30 / 1313.71 / 1313.71 | 301.79 / 308.68 / 308.68 | 8/8 |
| NUC A → C | Changing tree CPU, ms/s | 1265.56 / 1294.17 / 1294.17 | 607.28 / 652.26 / 652.26 | 4/4 |
| NUC A → C | Median crop, ms | 5.44 / 5.46 / 5.46 | 0.43 / 0.46 / 0.46 | 4/4 |
| ARM B → C | Held app, MiB | 44.60 / 45.03 / 45.03 | 31.01 / 31.12 / 31.12 | 8/8 |
| ARM B → C | Held tree, MiB | 1732.50 / 1736.80 / 1736.80 | 1717.40 / 1719.85 / 1719.85 | 8/8 |
| ARM B → C | Held tree CPU, ms/s | 181.22 / 228.60 / 228.60 | 168.00 / 209.81 / 209.81 | 6/8 |
| ARM B → C | Changing tree CPU, ms/s | 973.23 / 1024.65 / 1024.65 | 830.80 / 843.82 / 843.82 | 3/4 |
| ARM B → C | Median crop, ms | 1.62 / 1.63 / 1.63 | 0.66 / 0.68 / 0.68 | 4/4 |

| Comparison | Measure | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| NUC B → C, offsets | Tree CPU, ms/s | 934.5 / 1320.2 / 1320.2 | 629.1 / 733.3 / 733.3 | 10/10 |
| NUC B → C, CPU offsets | Tree CPU, ms/s | 1800.1 / 1861.1 / 1861.1 | 1592.0 / 1714.5 / 1714.5 | 10/10 |
| ARM B → C, offsets | Tree CPU, ms/s | 936.9 / 1034.5 / 1034.5 | 805.4 / 852.1 / 852.1 | 9/10 |
| NUC B → C, varying background | Tree CPU, ms/s | 1294.6 / 1302.7 / 1302.7 | 1324.2 / 1370.4 / 1370.4 | 0/4 |
| NUC B → C | Startup peak tree, MiB | 1219.7 / 1257.2 / 1257.2 | 1265.9 / 1271.1 / 1271.1 | 1/4 |
| NUC B → C | 32 s active, MiB | 339.2 / 341.8 / 341.8 | 326.4 / 329.7 / 329.7 | 8/8 |
| NUC B → C | 22 s after Stop, MiB | 317.5 / 320.4 / 320.4 | 319.1 / 322.0 / 322.0 | 4/8 |

| Comparison | Scene | B crops | B requests | C crops | C requests |
|---|---|---:|---:|---:|---:|
| NUC B → C | Held | 1459 | 265 | 1477 | 258 |
| NUC B → C | Offsets | 856 | 642 | 885 | 381 |
| NUC B → C | Varying | 337 | 336 | 345 | 345 |
| ARM B → C | Held | 1673 | 264 | 1680 | 257 |
| ARM B → C | Offsets | 913 | 629 | 954 | 464 |

### The brief memory peak while loading the model

In the four extra saved-area pairs, typical sampling gaps were about
14 ms. The worker exceeded 500 MiB of private working set at just
two or three samples per launch. Its recorded peak working set was
much less variable than the sampled peaks of private pages. The two
fields count different kinds of memory.

An initial 1,350 ms window required the peak to occur between
500 and 1,150 ms after worker creation. One B → C block met the
rule. Two A → C blocks each had four late peaks in 16 launches,
including three samples at the final sweep across the two blocks.
In one launch the last fast sample showed 882 MiB while an ordinary
sample later reached 1,245 MiB. Waiting for lower host load before
launch did not prevent a second miss. Retain all three blocks as
diagnostics only. Widen the window for both comparisons.

Repeat with a separate, faster measurement. First verify the sampler
with one B → C pair. Then use eight B → C pairs and eight independent
A → C pairs. Before each block, warm up with one regular pair.
Follow the process tree through the first result. During the model
load, hold handles to the app and its children from the first
sample at least 125 ms into the worker lifetime through 2,950 ms.
Require the peak between 500 and 2,650 ms, above all ordinary
samples outside this window. Check process IDs and creation times
before and after this window.
Inside it, sample just memory counters in a fixed order. Each sweep
reads the worker first. The columns for individual processes are
their contributions at the sampled tree high point. Each other
peak is the maximum of its own counter in the window.

[Fast samples](2026-12-18-crest.csv) include the worker age at peak,
gaps between samples above 500 MiB, the sweep time, and the largest
ordinary measurement outside this window. The tree peak is still
a lower bound. Timing and CPU results use other launches.

| Comparison | Measure | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| NUC B → C | Samples over 500 MiB | 161.50 / 343.00 / 343.00 | 120.00 / 371.00 / 371.00 | 4/8 |
| NUC B → C | Median gap, ms | 1.01 / 1.02 / 1.02 | 1.01 / 1.02 / 1.02 | 3/8 |
| NUC B → C | Maximum gap, ms | 2.01 / 2.04 / 2.04 | 2.01 / 2.50 / 2.50 | 3/8 |
| NUC B → C | Tree private, MiB | 1270.92 / 1272.59 / 1272.59 | 1279.42 / 1280.51 / 1280.51 | 0/8 |
| NUC B → C | Worker at peak, MiB | 1099.47 / 1100.52 / 1100.52 | 1099.96 / 1100.73 / 1100.73 | 3/8 |
| NUC B → C | App at peak, MiB | 29.37 / 30.02 / 30.02 | 37.53 / 37.77 / 37.77 | 0/8 |
| NUC B → C | Tree commit peak, MiB | 1962.88 / 1976.04 / 1976.04 | 1962.73 / 1968.47 / 1968.47 | 5/8 |
| NUC B → C | Tree working set peak, MiB | 2090.47 / 2714.62 / 2714.62 | 2032.16 / 2742.55 / 2742.55 | 4/8 |
| NUC A → C | Samples over 500 MiB | 72.00 / 336.00 / 336.00 | 68.00 / 76.00 / 76.00 | 5/8 |
| NUC A → C | Median gap, ms | 1.01 / 1.02 / 1.02 | 1.01 / 1.08 / 1.08 | 2/8 |
| NUC A → C | Maximum gap, ms | 1.52 / 2.53 / 2.53 | 1.56 / 2.05 / 2.05 | 3/8 |
| NUC A → C | Tree private, MiB | 1265.94 / 1271.04 / 1271.04 | 1273.36 / 1279.04 / 1279.04 | 2/8 |
| NUC A → C | Worker at peak, MiB | 1094.68 / 1099.24 / 1099.24 | 1095.73 / 1098.84 / 1098.84 | 5/8 |
| NUC A → C | App at peak, MiB | 29.57 / 29.78 / 29.78 | 37.47 / 37.66 / 37.66 | 0/8 |
| NUC A → C | Tree commit peak, MiB | 1989.57 / 2000.77 / 2000.77 | 1971.60 / 1987.93 / 1987.93 | 8/8 |
| NUC A → C | Tree working set peak, MiB | 1946.99 / 2715.45 / 2715.45 | 1923.68 / 1996.09 / 1996.09 | 8/8 |

In B → C, tree private memory at the peak rose from 1,270.9 to
1,279.4 MiB, higher in every pair. The app contributed 29.4
versus 37.5 MiB at the peak. The translation worker contributed
1,099.5 versus 1,100.0 MiB. The difference persisted in the six
pairs without a high CPU flag. Preparing the graphics device
earlier places its allocations in this window. The later saving
while holding a subtitle cannot be used to describe peak memory.

At this resolution many whole sweeps had identical start and
end times. A zero in the first block reflects the granularity
of the clock. It cannot bound the time needed to read the
process counters.

Repeat both comparisons with fresh launches, a precise Windows
wall clock for the sample timestamps and QueryPerformanceCounter
for the duration of each sweep (`qpc` rows). Keep the order,
warmup, window, binaries and time between sweeps unchanged.

| Comparison | Measure | Earlier | Later | Lower |
|---|---|---:|---:|---:|
| NUC B → C | Samples over 500 MiB | 62.500 / 68.000 / 68.000 | 61.000 / 70.000 / 70.000 | 4/8 |
| NUC B → C | Median gap, ms | 1.017 / 1.052 / 1.052 | 1.019 / 1.037 / 1.037 | 5/8 |
| NUC B → C | Longest sweep, ms | 0.110 / 0.153 / 0.153 | 0.083 / 0.108 / 0.108 | 7/8 |
| NUC B → C | Tree private, MiB | 1261.319 / 1265.703 / 1265.703 | 1270.975 / 1275.914 / 1275.914 | 0/8 |
| NUC B → C | Worker at peak, MiB | 1094.981 / 1101.352 / 1101.352 | 1096.903 / 1100.453 / 1100.453 | 3/8 |
| NUC B → C | App at peak, MiB | 24.043 / 24.387 / 24.387 | 32.047 / 32.363 / 32.363 | 0/8 |
| NUC B → C | Tree commit peak, MiB | 1958.070 / 1964.078 / 1964.078 | 1960.084 / 1973.215 / 1973.215 | 4/8 |
| NUC B → C | Tree working set peak, MiB | 1921.797 / 1929.145 / 1929.145 | 1911.430 / 1913.047 / 1913.047 | 8/8 |
| NUC A → C | Samples over 500 MiB | 67.500 / 77.000 / 77.000 | 69.000 / 75.000 / 75.000 | 4/8 |
| NUC A → C | Median gap, ms | 1.009 / 1.019 / 1.019 | 1.009 / 1.026 / 1.026 | 2/8 |
| NUC A → C | Longest sweep, ms | 0.103 / 0.163 / 0.163 | 0.103 / 0.204 / 0.204 | 3/8 |
| NUC A → C | Tree private, MiB | 1261.660 / 1264.555 / 1264.555 | 1267.377 / 1274.691 / 1274.691 | 0/8 |
| NUC A → C | Worker at peak, MiB | 1096.943 / 1100.117 / 1100.117 | 1094.836 / 1099.438 / 1099.438 | 6/8 |
| NUC A → C | App at peak, MiB | 23.920 / 24.266 / 24.266 | 32.135 / 32.297 / 32.297 | 0/8 |
| NUC A → C | Tree commit peak, MiB | 1974.903 / 1980.379 / 1980.379 | 1959.045 / 1970.262 / 1970.262 | 7/8 |
| NUC A → C | Tree working set peak, MiB | 1935.858 / 1937.898 / 1937.898 | 1910.150 / 1925.184 / 1925.184 | 8/8 |

The longest precisely timed sweep above 500 MiB took 0.204 ms. In every run the highest observed private working set fell inside the faster window.

No high background load flag fired in the 32 scored launches with
the precise timer. At the peak, private pages rose from 1,261.3 to
1,271.0 MiB for B → C and from 1,261.7 to 1,267.4 MiB for A → C.
C was higher in all 16 pairs. Its app process alone was about 8 MiB
larger at this point in both comparisons. The peak working set
including shared pages went down in all 16 pairs. These two
measurements answer different questions and should stay separate.

### Why memory can be higher after Stop

In the 32-second holds, the tree at 22 seconds after Stop measured
298.7 → 317.8 MiB in the direct A → C comparison. The two center
A values came from different reader states. The translation worker
stayed loaded. The OCR process did sometimes change.

Inspect the final request before the button press. Count a pending
read if it has a call mark but no return mark yet. Check for a new
reader handshake as the language list refreshes. Separately check
whether the same Core process still has more than 20 MiB of private
memory 3.5 seconds after Stop. In all 48 holds the two checks agree.
A compact replacement can answer a language query without reloading
the recognition model. [Individual records](2026-12-18-resident.csv).

| Series | Build | Reader | Count | Core at 22 s, MiB | Tree at 22 s, MiB | Restart, ms |
|---|---|---|---:|---:|---:|---:|
| NUC A → B | A | kept | 3 | 42.4 / 42.8 / 42.8 | 320.2 / 320.4 / 320.4 | 573.1 / 590.8 / 590.8 |
| NUC A → B | A | replaced | 5 | 3.8 / 3.9 / 3.9 | 278.6 / 280.9 / 280.9 | 616.9 / 634.4 / 634.4 |
| NUC A → B | B | kept | 8 | 42.4 / 43.5 / 43.5 | 318.0 / 322.0 / 322.0 | 507.4 / 528.6 / 528.6 |
| NUC B → C | B | kept | 8 | 42.1 / 43.0 / 43.0 | 317.5 / 320.4 / 320.4 | 497.6 / 525.6 / 525.6 |
| NUC B → C | C | kept | 8 | 42.4 / 43.1 / 43.1 | 319.1 / 322.0 / 322.0 | 361.2 / 372.8 / 372.8 |
| NUC A → C | A | kept | 4 | 42.6 / 42.7 / 42.7 | 319.4 / 320.4 / 320.4 | 585.5 / 588.2 / 588.2 |
| NUC A → C | A | replaced | 4 | 3.8 / 3.9 / 3.9 | 279.0 / 279.3 / 279.3 | 610.0 / 619.6 / 619.6 |
| NUC A → C | C | kept | 8 | 42.4 / 43.8 / 43.8 | 317.8 / 324.4 / 324.4 | 367.1 / 388.3 / 388.3 |

Stop cancelled an in-flight read in nine of 16 A launches. A new
reader appeared in those nine. The two Core processes then used
about 4 MiB together, versus about 42 MiB with the previous reader.
B and C issued fewer requests and had no such cancellation in this
block. Neither the idle timer nor the cancellation policy changed.
Grouping after the fact describes the observed states. It does not
isolate the effect of replacing the reader on restart time.

### Repeat Stop at different times

Shift the press by 0 to 1,140 ms in 60 ms steps from the first
translation. Hold the same greeting. In each process, do all 20
stops and restarts. Give the app 2.5 seconds between Stop and
restart. Change the sequence of delays in each block. Run each of
the six possible build orders once. The same delay sequence applies
to the three builds in a block. A short C rehearsal is extra.

Require exactly one expected translation per start, distinct
sessions, one persistent translation worker and no new captures
between a completed Stop and restart. Count a retained reader by
process identity and private working set. Measure the median of
valid memory samples 1.2 to 2.4 seconds after each Stop. The live
reader may be replaced. [All 360 stops](2026-12-18-stop.csv).

| Build | Reader | Stops | Pending | New reader | Core, MiB | Tree, MiB | Restart, ms |
|---|---|---:|---:|---:|---:|---:|---:|
| A | kept | 88 | 2 | 0 | 42.1 / 43.4 / 43.7 | 341.5 / 354.3 / 359.0 | 582.9 / 606.4 / 1002.8 |
| A | replaced | 32 | 32 | 32 | 4.0 / 4.6 / 4.6 | 303.2 / 316.1 / 318.0 | 605.8 / 633.5 / 637.1 |
| B | kept | 113 | 1 | 0 | 42.3 / 43.0 / 43.0 | 341.5 / 353.3 / 356.6 | 498.5 / 529.5 / 541.7 |
| B | replaced | 7 | 7 | 7 | 4.0 / 4.5 / 4.5 | 303.1 / 306.8 / 306.8 | 527.5 / 542.0 / 542.0 |
| C | kept | 113 | 1 | 0 | 42.0 / 42.3 / 43.0 | 341.7 / 355.4 / 377.8 | 357.2 / 387.8 / 390.9 |
| C | replaced | 7 | 7 | 7 | 4.0 / 4.0 / 4.0 | 306.7 / 335.8 / 335.8 | 364.6 / 385.9 / 385.9 |

For a drift check, take the median over the first five and last
five stops in each process. The last column compares those two
numbers **within** each process. The three columns summarize six
processes each. The values include both reader states. They describe
20 cycles and cannot rule out growth in longer sessions.

| Build | Role | First five, MiB | Last five, MiB | Last minus first, MiB |
|---|---|---:|---:|---:|
| A | App | 34.9 / 35.2 / 35.2 | 38.6 / 39.6 / 39.6 | 3.9 / 4.4 / 4.4 |
| A | Core | 42.3 / 43.4 / 43.4 | 42.0 / 42.6 / 42.6 | -0.3 / 38.2 / 38.2 |
| A | Web | 151.8 / 156.5 / 156.5 | 155.8 / 159.0 / 159.0 | 4.1 / 5.3 / 5.3 |
| A | Worker | 101.9 / 102.0 / 102.0 | 102.3 / 102.5 / 102.5 | 0.5 / 0.5 / 0.5 |
| A | Tree | 328.9 / 332.9 / 332.9 | 341.4 / 344.3 / 344.3 | 14.0 / 39.5 / 39.5 |
| B | App | 34.9 / 35.0 / 35.0 | 38.6 / 39.2 / 39.2 | 3.7 / 4.3 / 4.3 |
| B | Core | 42.0 / 42.5 / 42.5 | 42.3 / 43.0 / 43.0 | 0.3 / 1.0 / 1.0 |
| B | Web | 151.5 / 153.2 / 153.2 | 156.3 / 157.4 / 157.4 | 5.1 / 6.0 / 6.0 |
| B | Worker | 101.6 / 102.0 / 102.0 | 102.1 / 102.5 / 102.5 | 0.5 / 0.5 / 0.5 |
| B | Tree | 331.0 / 333.9 / 333.9 | 342.8 / 342.9 / 342.9 | 10.0 / 17.3 / 17.3 |
| C | App | 34.8 / 35.0 / 35.0 | 37.6 / 38.3 / 38.3 | 2.9 / 3.2 / 3.2 |
| C | Core | 42.0 / 42.2 / 42.2 | 42.0 / 42.2 / 42.2 | -0.0 / 0.2 / 0.2 |
| C | Web | 149.7 / 151.9 / 151.9 | 156.5 / 157.9 / 157.9 | 5.9 / 8.1 / 8.1 |
| C | Worker | 101.8 / 102.2 / 102.2 | 102.3 / 102.6 / 102.6 | 0.5 / 0.5 / 0.5 |
| C | Tree | 330.7 / 332.8 / 332.8 | 340.7 / 342.6 / 342.6 | 11.4 / 16.2 / 16.2 |

All 360 restarts produced the expected greeting. Across 120
stops per build, median restart time was 587 ms on A, 499 ms
on B and 357 ms on C. Median Stop time was 339 ms on each.
B and C each replaced the reader seven times. A replaced it
32 times. For a few pending calls the original reader remained.
A call without a reply at the instant of the button press does
not guarantee that cancellation will still be needed.

### Repeat when other work overlaps Stop

During the third block, another build ran while A was
finishing its 20th restart. The one-second samples included a
run of five at or above 40% system CPU. The final restart took
1,003 ms, versus a median of 587 ms for the previous 19 restarts
in that process. The fourth block also had a build flag
during A, with only one consecutive high CPU sample. Keep both
in the 360 stops. The overlap flags describe a possible
scheduling effect. They do not establish what caused the delay.

For every block flagged by the [host checks](#background-activity),
run all three builds again with the same order and offsets. The
[repeat table](2026-12-18-stop-confirm.csv) includes the original
results, the background runs and a controlled refresh. The columns
ending in `_s` give the longest run of consecutive one-second
samples triggering each condition. A flag applies to a process,
hence all 20 of its rows.

The first replay failed the original condition on language
refreshes. All 360 original stops included one fresh catalog and
status request before restarting. Across 120 stops in the replay
**neither** request ran. Home's focus listener normally starts
these requests. An independent check found a different window
in the foreground. Windows declined a normal foreground request
for a five-stop C trial and no refresh followed any Stop there.

Keep this as a separate background observation. Require zero
catalog and status calls and replies between Stop and restart
in that group. For a third pass, dispatch one focus event inside
Home just after Stop completes. Require no native focus event,
and exactly one call and reply for each request on every stop.
The original requests could start just before Stop completed.
In block 3, median status request times by build were 2–3 ms
before completion. Keep comparisons within a pass. In particular,
a lower background working set does not establish an effect of
a code change. All three passes check the same translation, worker
and no-capture conditions. Replay 0 is the original, 1 is the
background case and 2 includes the controlled focus event.

Measure reader identity before Stop using only complete counter
sweeps. The initial scorer checked the sweep start. A sweep in
the controlled A run began 0.56 ms before Stop and ended 14 ms
later, partway through reader teardown. Its last reading already
showed zero private memory. Of 600 stops across these tests,
111 had a sweep straddling the boundary. Requiring the sweep to
end before Stop left all original 360 rows unchanged. Apply this
rule to all three passes and the longer check below.

| Block | Build | Run | Flag | Replaced | Restart, ms | Stopped tree, MiB |
|---|---|---|---:|---:|---:|---:|
| 3 | B | First | 0 | 1 | 509.6 / 529.3 / 541.4 | 337.2 / 347.9 / 350.7 |
| 3 | B | Background | 0 | 1 | 526.5 / 570.7 / 574.5 | 335.3 / 345.2 / 349.2 |
| 3 | B | Controlled | 0 | 1 | 495.4 / 521.0 / 528.5 | 334.0 / 343.6 / 347.6 |
| 3 | A | First | 1 | 6 | 590.8 / 632.9 / 1002.8 | 340.0 / 354.3 / 355.3 |
| 3 | A | Background | 0 | 5 | 589.5 / 663.4 / 669.2 | 335.1 / 356.2 / 360.2 |
| 3 | A | Controlled | 0 | 4 | 573.0 / 604.8 / 605.4 | 335.1 / 347.3 / 350.1 |
| 3 | C | First | 0 | 1 | 356.9 / 378.8 / 388.3 | 342.4 / 354.9 / 358.8 |
| 3 | C | Background | 0 | 1 | 368.9 / 403.5 / 404.1 | 333.8 / 345.7 / 352.1 |
| 3 | C | Controlled | 0 | 1 | 358.3 / 388.2 / 388.6 | 337.2 / 350.6 / 353.4 |
| 4 | B | First | 0 | 1 | 498.1 / 529.5 / 530.0 | 342.5 / 353.3 / 355.7 |
| 4 | B | Background | 0 | 1 | 495.8 / 529.9 / 540.0 | 333.4 / 343.7 / 348.0 |
| 4 | B | Controlled | 0 | 1 | 495.2 / 511.1 / 519.7 | 332.3 / 343.7 / 345.2 |
| 4 | C | First | 0 | 1 | 357.9 / 387.8 / 389.9 | 339.6 / 351.0 / 353.6 |
| 4 | C | Background | 0 | 1 | 356.5 / 368.5 / 388.6 | 331.1 / 342.9 / 345.1 |
| 4 | C | Controlled | 0 | 1 | 357.4 / 403.6 / 412.1 | 335.4 / 347.5 / 349.6 |
| 4 | A | First | 1 | 4 | 585.0 / 607.3 / 619.6 | 344.3 / 358.7 / 359.0 |
| 4 | A | Background | 0 | 4 | 572.7 / 636.1 / 638.7 | 333.4 / 346.0 / 348.8 |
| 4 | A | Controlled | 0 | 6 | 584.1 / 603.0 / 607.3 | 332.1 / 339.4 / 346.5 |

Neither replay triggered a host flag. Each version contributed
40 restarts per pass. From B to C the medians were 503 → 357 ms
in the flagged blocks, 513 → 358 ms in the background and
495 → 358 ms with the controlled refresh. A's longest restart
fell from 1,003 ms to 669 and 607 ms respectively. The stopped
tree medians for B and C differed by less than 4 MiB in each
pass and changed direction. There is no consistent post-Stop
memory saving here.

### Does memory keep rising after 20 stops?

In the short blocks the median app reading on C rose from
33.8 MiB at Stop 1 to 38.0 MiB at Stop 20. The model worker
also had a larger reading near Stop 20 in all three builds.
Run [120 stops per process](2026-12-18-cycles.csv) on B, C, C
and B. In the first pair, use all six sequences of 20 delays
in the same process. Reverse the block order in the second pair.
Use the same controlled refresh after Stop as in the third
pass above. Keep the answer, capture and worker checks. Record private
working set and private commit separately. Read kernel handles
and Windows GDI and USER object counts from the launched app.

Each column gives the median of ten consecutive stops. CPU or
memory pressure elsewhere may change observed working sets.
The private test builds retain timing marks until exit. Their
count is included to show how much the trace itself grows.

| Measurement | Run | 1–10 | 11–20 | 51–60 | 91–100 | 111–120 |
|---|---|---:|---:|---:|---:|---:|
| App MiB | B1 | 30.0 | 32.0 | 41.6 | 45.1 | 47.3 |
| App MiB | C2 | 30.2 | 31.7 | 38.8 | 43.1 | 44.8 |
| App MiB | C3 | 29.8 | 31.6 | 39.5 | 43.3 | 44.2 |
| App MiB | B4 | 29.9 | 32.4 | 38.5 | 46.0 | 46.9 |
| App commit MiB | B1 | 36.9 | 38.7 | 49.2 | 53.7 | 55.0 |
| App commit MiB | C2 | 37.3 | 39.6 | 47.0 | 51.1 | 53.0 |
| App commit MiB | C3 | 36.4 | 38.6 | 47.4 | 51.4 | 52.0 |
| App commit MiB | B4 | 36.6 | 39.1 | 45.4 | 53.9 | 55.0 |
| Worker MiB | B1 | 101.6 | 102.0 | 115.1 | 115.4 | 115.4 |
| Worker MiB | C2 | 101.7 | 102.2 | 115.2 | 115.4 | 115.4 |
| Worker MiB | C3 | 101.8 | 102.1 | 115.2 | 115.3 | 115.4 |
| Worker MiB | B4 | 102.2 | 102.6 | 115.9 | 116.1 | 116.2 |
| Web MiB | B1 | 152.7 | 154.9 | 159.8 | 166.0 | 166.8 |
| Web MiB | C2 | 166.0 | 158.9 | 160.6 | 165.5 | 167.9 |
| Web MiB | C3 | 160.2 | 162.6 | 164.9 | 170.0 | 172.3 |
| Web MiB | B4 | 155.7 | 158.1 | 162.1 | 167.2 | 169.4 |
| Tree MiB | B1 | 328.9 | 333.3 | 360.2 | 370.6 | 374.2 |
| Tree MiB | C2 | 342.0 | 337.5 | 359.5 | 368.3 | 372.3 |
| Tree MiB | C3 | 335.6 | 341.4 | 363.7 | 372.8 | 377.8 |
| Tree MiB | B4 | 334.0 | 338.1 | 360.6 | 373.5 | 376.7 |

| Measurement | Run | 1–10 | 11–20 | 51–60 | 91–100 | 111–120 |
|---|---|---:|---:|---:|---:|---:|
| Handles | B1 | 525.0 | 564.0 | 607.0 | 608.0 | 608.0 |
| Handles | C2 | 537.0 | 560.0 | 607.0 | 613.5 | 613.0 |
| Handles | C3 | 537.0 | 572.0 | 608.0 | 613.0 | 612.0 |
| Handles | B4 | 529.0 | 557.0 | 602.0 | 604.0 | 604.0 |
| GDI | B1 | 27.0 | 27.0 | 27.0 | 27.0 | 27.0 |
| GDI | C2 | 27.0 | 27.0 | 27.0 | 27.0 | 27.0 |
| GDI | C3 | 27.0 | 27.0 | 27.0 | 27.0 | 27.0 |
| GDI | B4 | 27.0 | 27.0 | 27.0 | 27.0 | 27.0 |
| USER | B1 | 54.0 | 58.0 | 60.0 | 61.0 | 61.0 |
| USER | C2 | 57.0 | 58.0 | 60.0 | 62.0 | 62.0 |
| USER | C3 | 57.0 | 60.0 | 60.0 | 62.0 | 62.0 |
| USER | B4 | 54.0 | 56.0 | 58.0 | 59.0 | 59.0 |
| Test marks | B1 | 270.5 | 717.5 | 2,480.0 | 4,266.0 | 5,191.0 |
| Test marks | C2 | 265.5 | 718.5 | 2,467.0 | 4,229.0 | 5,142.0 |
| Test marks | C3 | 276.0 | 745.0 | 2,505.5 | 4,249.0 | 5,110.5 |
| Test marks | B4 | 282.0 | 753.0 | 2,512.5 | 4,265.0 | 5,141.5 |
| Restart, ms | B1 | 491.1 | 505.4 | 493.8 | 495.1 | 503.9 |
| Restart, ms | C2 | 355.2 | 352.6 | 354.1 | 351.6 | 356.1 |
| Restart, ms | C3 | 358.9 | 355.8 | 357.5 | 353.3 | 350.9 |
| Restart, ms | B4 | 495.2 | 498.5 | 504.1 | 491.8 | 496.4 |

All 484 starts, including the four first starts, delivered a
matching source and translation on GPU. The 240 paired restarts
on C were all sooner. Across restarts the median went from
495.1 to 355.4 ms and p95 from 526.0 to 388.1 ms. The Stop
itself took 332.0 and 331.8 ms at the median. All four processes
had full host coverage without a flag.

B released and relaunched its reader 12 times in 240 stops.
C did so 17 times, including 15 with a request already pending
when the UI issued Stop. In the other two, a new frame started
within 0.6 ms after that mark. The OCR call followed 1.8 or 1.5 ms
after the mark, while Stop was still running. No new capture
started between Stop completion and the next request to start.

From stops 51–60 to 111–120, app private working set rose
5.7 and 8.4 MiB on B and 6.1 and 4.7 MiB on C. App private
commit also rose in all four. Worker growth over this part was
under 0.4 MiB. Tree working set rose 12.8–16.1 MiB. GDI was
flat. The last two windows had the same number of USER objects
and no increase in median handle count. Check separately for the
cost of retaining the timing marks. These measurements alone
cannot establish whether memory reaches a plateau.

### Close before the startup task connects the reader

C starts the reader after sending the startup settings. The
receiving thread can exit before the sender runs again. Test
that ordering directly with the real official Core on the NUC.
Register, read status, finish shutdown, then execute the queued
connection. Require the translation process to be gone, status
metadata still present and no live reader after the connection.

All three trials of C failed the last assertion. Invalidation
marked the cached status as unready but left the metadata intact.
A task starting this late already sees the new generation, so a
check for a change during the handshake cannot catch it. Check
the stopped flag while holding the reader lock, preserving the
existing generation check for a concurrent exit. All three new
trials passed. Commit `cbcbd2cf` adds the check and extends
`real_core_handshake_status_and_shutdown`. These runs establish
the ordering issue. They do not estimate how often it happens.

### Close while the UI is still registering listeners

In a separate test, make the native bridge leave one registration
pending, or delay settings, reader, shortcut and wizard responses.
Close Home or make a different registration fail before releasing
the pending request. Check for remaining listeners, late shortcut
actions, display requests, window changes and update timers.
Waiting for all the registrations before taking ownership kept
live subscriptions attached until the slowest one returned.

Thirteen checks failed before the fix. Commit `3447a11b` releases
each subscription independently, keeps shortcut registration last
and prevents a late wizard response from scheduling more work.
The four affected test files passed all 127 checks, including
assertions while requests were still pending. These tests control
the order of responses. They do not measure Windows timings.

A separate native ARM64 check on C passed Rust lint, the
source and official Core test stages, and all 263 browser
tests. The frontend unit command failed one of 1,012 tests.
The coverage check caught `src/ui/listener-group.ts` missing
from the list of files being measured. The subsequent
`3447a11b` change includes that module. Keep C's failure
separate from the final version's verification below.

### Cancel Start before model loading

Hold the engine status reply until after Stop, overlay cancellation,
translation exit or Home teardown. Return a cold engine and check for
a new load, a leaked progress subscription and a late translation
command. Also start again before returning the old reply. Six tests
failed before the change. Two additional cases showed that a cancelled
Start could hide the successful or failed result of an existing shared
warmup and leave Home showing preparation.

Commit `56d32268` gives each Start its own progress subscription and
checks ownership before each new command. Home keeps the result of an
existing warmup unless a newer status read supersedes it. A live Start
checks the execution policy again. Both affected files passed all
29 tests. These cases cover requests sent from Home. Model work already
sent to Core can still finish.

## Windows check after the startup fixes

Use the same x64 NUC, display, isolated profile and official Core as
above. The instrumented release executable for `079ce0a6c8dd5488f9e0a028d1cce87b82d9d84c`
had SHA-256 `32f2db363482ce0d0b61b4fd57dde3406cc6511f2d1bb7350a4bf7b745707f72`.
Commit `21614c73` later removed an experiment from the source
reader. The app still sends its images to the same official binary.
The following runs check behavior. They have no paired baseline.

Open the language picker, start a capture, check the translated text,
stop and restart in the same process. Repeat with a saved region.
The three picker times were 877.3, 469.6 and 446.9 ms, including
the first launch after the build without a warmup. From Start, the
first GPU result arrived in 3,197 and 3,205 ms. The two restarts
each took 371 ms, rounded. Each restart had a new session ID.

Check copies of the app in order with intact files, a wrong executable
digest in the metadata, a changed byte in the license, then intact
files again. Only the intact copies registered Core and completed
the handshake. The language pair stayed available in all four.

Run the [native scenarios](../../evals/band-gate/README.md) at 1×.
The first two use an authored moving background and the third
uses the same 30-second H.264 file as the video series.
Time the translation events with the fixture report. These values
use the per-frame log and its timing origin. Use the unlogged video
series above for the wait from redraw to the translated event.

| Check | Frames sampled | Translated | False on blank | Median / p95 / max, ms |
|---|---:|---:|---:|---:|
| Equal widths, 120 s | 616 | 30/30 | 0 | 295.0 / 363.7 / 373.0 |
| Visible text and blanks, 120 s | 671 | 5/5 | 0 | 263.0 / 315.6 / 325.0 |
| Video, 30 s | 166 | 30/30 | 0 | 277.5 / 295.0 / 296.0 |

The visible text check includes the watermark and all four names.
The digits-only timer produced no required text. No source was
missed or held back. Two video attempts failed the window ownership
check before scoring. Move the video within the offline WebView2
player, preserving the scale and playback rate. The checked subtitle
area started at (964, 632) and measured 1,024 × 112 logical pixels.
The player reported 900 frames, zero dropped, 899 presentation
callbacks and a maximum timestamp drift of 42.2 ms.

## Scope and exceptions

A background window experiment missed its required 25 ms
picker saving. Waiting until Start to create the overlay
also caused a reload in each of six starts after interaction.
It stayed out of the app. Desktop input stopped that separate
experiment before its last two groups. None of its launches
contribute to the comparisons above.

A failed desktop or fixture-ownership check invalidates the
affected run. Restart the affected series with the same order
and keep the failed attempt in the private record. Sampling
can miss transient processes or short peaks. An early no-flag
reading does not establish exclusive use of the machine.
The checks use local assets and authored text. They exclude
installation, a cold OS cache, package lifecycle, protected
streams and long-term idle power.
