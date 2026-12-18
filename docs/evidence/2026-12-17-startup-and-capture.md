# Windows ARM64 startup, capture and translation memory

On this laptop, opening the target menu in a new process took 959 ms
at the median before the changes and 660 ms after with the displays on. Warm menu timings
were essentially unchanged. In the controlled window test a new full-size frame
supplied the selected pixels in 2.18 ms versus 9.32 ms, and the app's
private working set fell by about 24 MiB. Identical subtitle images
needed fewer reader calls. The released engine still dominates the
wait for the first translation. Startup peaks for the entire process
tree did not consistently fall.

## Scope and setup

Compare release checkout builds at `b9db5ac12853e15c28c80e0ecf2dd47997026d91`
and `c8e0e32182fa5c2c1348808964af15bdd7e40b16`. The application uses
the same [reviewed ARM64 Core 0.3.5](https://github.com/PeterShanxin/Meowcal-Sub/releases/tag/core-v0.3.5)
in both builds. The [source Core measurements](2026-12-17-core-readiness-and-memory.md)
cover separate builds with the same version number. Shipping the Core changes
requires a reviewed release and an app dependency update.

- Windows 11 ARM64 build 26300.10248, Snapdragon X Elite X1E80100, 31.6 GiB RAM,
  Adreno X1-85 driver 31.0.148.0, AC power, WebView2 159. The internal display
  runs at 3120 × 2080, 200% scaling, left of a 125% primary display.
- Rust 1.98.1, Node 24.22.0, locked dependencies. Build each revision with Vite in release
  mode, Tauri custom protocol and native ARM64 release. Use one codegen
  unit with LTO and stripping disabled. Use a separate development
  identifier and WebView2 data directory. Keep both native windows and the tray. Use identical temporary
  timing marks in both binaries. Remove them after building.
- Use completed setup, installed assets, English (US) to simplified Chinese,
  Automatic profile and the built-in PP-OCRv6 reader. Disable usage reporting,
  startup updates and shortcuts in the test profile. Reuse the measured NPU
  profile with HY-MT1.5-1.8B Q4_K_M. Model SHA-256
  `4383ac0c3c8e476de98ff979c2a3f069f8c4fb385e7860cf2d28da896cc477c7`.
- A cold run starts a new app process after the old tree exits. Keep Windows
  file caches and the WebView2 profile. No reboot or first-install timing.
  Seed 14 fresh session logs in a new directory per run. Unless specified,
  alternate baseline and candidate in blocks of ABBA and BAAB. Wait four
  seconds between process runs. All valid samples count, including slow runs.
  Timings are **median / nearest-rank p95 / maximum** in ms. The p95 equals
  the maximum in small groups. Report memory in MiB.

Measure the powered desktop and display standby separately. The native windows,
renderer, tray, DOM clicks and frame callbacks were active in both conditions.
Neither series times a physical mouse click or panel response.

## Home

Use one excluded warmup per build. Start with the same window position and
size (1363 × 1001 physical pixels after restore), without a saved region.
Measure from immediately before process creation. Wait for the native show,
two animation frames, an enabled Home action and a hit-testable target button.
Click the target button inside the WebView. Check that the picker is open,
has a selected item, all 36 targets, five installed OCR languages and loaded
settings. End after two animation frames and a nonempty menu rectangle.

For each warm run, dismiss the picker, refresh the controller and wait for the
new catalog. Reopen the same picker. Measure from refresh to completion of
the menu check and dismissal. Repeat three times in each process.

Use 20 adjacent pairs of launches per display condition, with ten AB and
ten BA pairs. Run the idle memory check separately in eight pairs, sampling
3.2 seconds after the first menu check.

### Displays on

| Native Home | Baseline | Candidate |
|---|---:|---:|
| Launch to open menu | 959 / 1507 / 1538 | 660 / 960 / 1022 |
| Launch to native show | 926 / 1469 / 1495 | 587 / 878 / 983 |
| Warm refresh and reopen | 66.5 / 125.7 / 145.7 | 66.4 / 110.0 / 127.6 |
| First click to populated popover | 7.8 / 10.6 / 12.3 | 7.5 / 11.6 / 12.1 |
| App CPU through all four checks and exit | 484 / 703 / 781 | 297 / 359 / 391 |
| Bundled Core resource digests | 257.6 / 391.1 / 429.6 | 60.2 / 85.4 / 100.2 |
| Rust entry to Core registration start | 398.7 / 596.6 / 625.9 | 11.5 / 18.1 / 18.2 |
| Event loop to main WebView callback | 304.5 / 434.4 / 470.6 | 297.3 / 449.1 / 451.7 |
| Main callback to setup (includes overlay) | 83.6 / 150.9 / 154.5 | 89.5 / 145.0 / 165.9 |
| Launch to persisted settings gate | 781 / 1205 / 1209 | 429 / 654 / 658 |
| Gate to frontend show request | 110.1 / 229.1 / 244.0 | 110.9 / 195.4 / 282.8 |
| Wait for stable geometry | 31.0 / 40.1 / 40.6 | 33.3 / 40.3 / 40.6 |

Both displays were powered on for this series. In all 20 pairs the new
process opened the menu sooner. The median paired saving was 301 ms,
with 300 ms in the ten baseline-first pairs and 301 ms in the ten
candidate-first pairs. Across 60 warm reopens per build the median
changed by less than one millisecond. See the
[powered-display measurements](2026-12-17-powered-home.csv).

| Home memory | Baseline | Candidate |
|---|---:|---:|
| Idle private working set | 253.7 / 259.6 / 259.6 | 251.3 / 259.9 / 259.9 |
| WebView2 share | 236.1 / 242.0 / 242.0 | 233.7 / 242.2 / 242.2 |
| Idle private commit | 323.3 / 329.9 / 329.9 | 321.9 / 330.2 / 330.2 |
| Peak through opening the menu | 234.6 / 242.1 / 242.1 | 224.4 / 234.2 / 234.2 |
| Peak through exit | 262.0 / 269.5 / 269.5 | 262.4 / 270.6 / 270.6 |

On idle Home, median private working set differed by only 2.4 MiB.
The sampled peak through exit differed by less than one MiB.

### Display standby

Repeat the same protocol with the displays in standby. See the
[standby measurements](2026-12-17-home.csv).

| Native Home | Baseline | Candidate |
|---|---:|---:|
| Launch to open menu | 874 / 1109 / 1123 | 617 / 1086 / 1272 |
| Launch to native show | 849 / 1084 / 1092 | 569 / 1042 / 1235 |
| Warm refresh and reopen | 66.9 / 85.2 / 95.4 | 67.0 / 86.2 / 96.5 |
| First click to populated popover | 8.0 / 12.2 / 12.7 | 7.3 / 11.2 / 11.5 |
| App CPU through all four checks and exit | 461 / 562 / 594 | 227 / 359 / 391 |
| Bundled Core resource digests | 236.9 / 308.2 / 308.2 | 55.0 / 73.1 / 73.7 |
| Rust entry to Core registration start | 360.6 / 467.5 / 469.8 | 11.0 / 14.4 / 14.6 |
| Event loop to main WebView callback | 277.9 / 361.6 / 363.9 | 296.7 / 754.1 / 796.9 |
| Main callback to setup (includes overlay) | 73.2 / 93.0 / 93.4 | 74.9 / 96.9 / 98.1 |
| Launch to persisted settings gate | 704 / 912 / 918 | 412 / 900 / 1005 |
| Gate to frontend show request | 100.0 / 133.1 / 137.1 | 105.5 / 174.6 / 188.6 |
| Wait for stable geometry | 34.0 / 40.6 / 40.8 | 37.7 / 41.6 / 41.8 |

The candidate opened the menu sooner in 16 of 20 pairs, seven of ten
baseline-first and nine of ten candidate-first. The median paired saving
was 270 ms. Across the 120 warm refreshes the distributions were close.
The 60 Core status calls in each warm arm took 48.8 / 63.3 / 68.0 and
48.3 / 67.2 / 78.8 ms. The change mainly benefits new processes.

The largest observed launch time increased. The slowest candidate
completed configuration in 211 ms from process launch, reached setup at
493 ms, then spent 502 ms between overlay policy setup and the end of
window restore. Two other launches reached the main WebView 797 and
754 ms after event loop entry. Both also took more than 480 ms
between the initial status request in the app and dispatch to Core.
Count the overlapping waits only once.

| Home memory | Baseline | Candidate |
|---|---:|---:|
| Idle private working set | 255.4 / 260.8 / 260.8 | 254.0 / 260.4 / 260.4 |
| WebView2 share | 237.9 / 243.3 / 243.3 | 236.4 / 242.9 / 242.9 |
| Idle private commit | 326.7 / 332.2 / 332.2 | 326.0 / 332.3 / 332.3 |
| Peak through opening the menu | 237.6 / 252.8 / 252.8 | 231.0 / 241.0 / 241.0 |
| Peak through exit | 261.1 / 266.9 / 266.9 | 260.2 / 270.7 / 270.7 |

There was little difference on idle Home. In a separate eight-pair
run with no interaction for 19 seconds, tree private working set at
6, 12 and 19 seconds had medians of 255.3, 185.4 and 186.0 MiB before
and 254.0, 185.2 and 185.7 MiB after. At 19 seconds the WebView2
processes accounted for 168.7 and 168.3 MiB. Private commit was 257.5
and 257.4 MiB respectively. Repeat the same menu checks after the wait.
The release of memory after six seconds occurred with both builds.

### What took the first 474 ms

The original 474 ms figure was one interval. In 12 new baseline
launches with stage timers at `b9db5ac`, the median from `main()` to the
start of Core registration was 473.38 ms. Both native windows had to be
created before registration began. Median stages need not add up to the
median total. For this set, p95 is the maximum.

| Original order at baseline | Median ms | p95 and max ms |
|---|---:|---:|
| Tauri context | 4.08 | 4.60 |
| Logging | 30.18 | 37.79 |
| Launch mode | 0.09 | 0.12 |
| App and plugin initialization | 4.61 | 5.31 |
| Entry into the event loop | 0.08 | 0.10 |
| Main WebView creation | 345.42 | 834.53 |
| Main callback through overlay creation to setup | 85.05 | 176.07 |
| Overlay policies | 0.53 | 0.92 |
| **Entry to registration** | **473.38** | **969.50** |

The measurement itself had created hundreds of log files. With the same
`7212188` binary, run all six permutations of 0, 14 and 900–911 files
twice. Logging took 2.12 / 2.97 / 2.97, 2.85 / 4.69 / 4.69 and
31.11 / 41.74 / 41.74 ms. The corresponding menu medians were 637, 668
and 638 ms. Keep the seven-day cleanup. Use 14 files in the comparison
below and the final numbers above.

See the [launch times by stage](2026-12-17-stages.csv).

| Time to registration | Before overlap | With overlap |
|---|---:|---:|
| Create Tauri context | 3.57 / 5.87 / 5.87 | 3.61 / 4.91 / 4.91 |
| Initialize logging | 2.35 / 3.06 / 3.06 | 2.51 / 3.47 / 3.47 |
| Check launch mode | 0.08 / 0.10 / 0.10 | 0.08 / 0.11 / 0.11 |
| Build app and initialize plugins | 3.98 / 5.02 / 5.02 | 3.88 / 4.85 / 4.85 |
| Last plugin to event loop | 0.08 / 0.10 / 0.10 | 0.50 / 0.67 / 0.67 |
| Event loop to main WebView | 282.44 / 356.41 / 356.41 | 280.37 / 831.45 / 831.45 |
| Main WebView to setup, including overlay | 73.40 / 93.79 / 93.79 | 72.61 / 90.58 / 90.58 |
| Install overlay policies | 0.55 / 1.10 / 1.10 | 0.45 / 0.62 / 0.62 |
| Main to registration | 365.64 / 457.53 / 457.53 | 10.88 / 13.49 / 13.49 |
| Core setup concurrent with windows | 0.00 / 0.00 / 0.00 | 132.88 / 442.54 / 442.54 |

The table compares `82cce44` (shared hash reader) with `7212188`
(also overlap registration with window creation). After the change,
the two WebView rows run **concurrently** with registration and do not
contribute to the remaining 10.88 ms. Use a separate set of 16 launch
pairs for each change, eight AB and eight BA. Run an excluded warmup
of each build first. Host load and window startup differed between the
two sets. Only compare builds within each set.

| Change and metric | Before | After | Lower in pairs |
|---|---:|---:|---:|
| Shared reader, full verification | 286 / 382 / 382 | 59 / 85 / 85 | 16/16 |
| Shared reader, process to menu | 1025 / 1428 / 1428 | 793 / 1450 / 1450 | 14/16 |
| Shared reader, app CPU | 453 / 609 / 609 | 266 / 391 / 391 | 16/16 |
| Overlap, full verification | 52 / 66 / 66 | 52 / 69 / 69 | 4/16 |
| Overlap, process to menu | 716 / 949 / 949 | 594 / 1206 / 1206 | 13/16 |
| Overlap, app CPU | 227 / 344 / 344 | 250 / 313 / 313 | 6/16 |

The first comparison starts at `b9db5ac`. It keeps the full pinned
hashes for the executable and license. The paired median menu saving
was 166 ms. The second saved another 114 ms in paired median time to
the open menu. It does not cut the amount of work in verification.
One blocking worker loads the settings, verifies Core and sets up
storage. Window setup waits for its result before allowing access to
the config. Main and overlay creation still run on the UI thread.
In the slowest overlap launch, reaching the main WebView took 831 ms.
Neither comparison shows an improvement in the worst observed menu time.

### WebView2 detail

For a separate diagnostic, build `90120d4` with extra marks in a private
copy of Wry 0.57.4. Time 24 cold Home interactions after one warmup.
Keep the accumulated logs for this diagnostic. The stages start after
logging. Mark the prior callback, environment and controller requests,
their callbacks, script registration and navigation. Record both windows
before writing the timings. Controller waits include message pumping.
A navigation request can finish before its document loads.

| WebView2 stages (ms) | Main | Overlay |
|---|---:|---:|
| Prior callback to Wry entry | 9.34 / 10.69 / 12.13 | 4.30 / 5.76 / 6.11 |
| COM and HWND setup | 1.00 / 1.48 / 1.66 | 0.79 / 0.91 / 0.97 |
| Request environment | 2.73 / 3.29 / 3.32 | 0.50 / 0.66 / 0.75 |
| Wait for environment | 0.00 / 0.01 / 0.01 | 0.00 / 0.00 / 0.00 |
| Request controller | 2.31 / 2.67 / 2.68 | 0.43 / 0.56 / 0.62 |
| Wait for controller | 215.51 / 236.55 / 626.29 | 16.42 / 19.97 / 21.50 |
| Settings, handlers and protocols | 27.76 / 35.23 / 49.62 | 39.86 / 44.68 / 47.13 |
| Register startup scripts | 4.48 / 7.75 / 14.08 | 4.87 / 19.84 / 39.00 |
| Request navigation | 0.03 / 0.03 / 0.04 | 0.03 / 0.03 / 0.04 |
| Parent, visibility and focus | 21.61 / 23.59 / 23.93 | 3.35 / 3.88 / 4.23 |
| Wry finish to Tauri callback | 1.53 / 1.68 / 1.79 | 3.85 / 4.22 / 4.32 |
| Total through WebView callback | 289.79 / 317.81 / 716.98 | 75.22 / 100.48 / 118.41 |

The controller wait accounted for 75.8% of main window time at the
median. In the slowest interaction, 626 of the 717 ms to the main WebView
went to that wait. The overlay spent 39.86 ms applying settings, handlers
and protocols. Setup waited 0.48 / 0.72 / 0.79 ms to receive the settings.
The subsequent gate-to-frontend interval took 107 / 128 / 129 ms.
The first Home status query and OCR language request took 57 / 70 / 94
and 40 / 50 / 76 ms with overlapping work.

### Registration failure

Run the two app builds with separate copies of the reviewed files under
monitor standby. Change a single byte in the license without changing its
length. Repeat with the adjacent metadata updated to the modified license
digest. Leave the executable untouched. Finally retry with the original
resources. This is a functional check, excluded from timing.

All four altered launches loaded the saved language pair but did not
register Core, complete a handshake or report installed OCR languages.
The changed metadata failed before the file hashes. A changed license
with the original metadata failed during verification. In the two intact
launches both builds registered, completed the handshake and returned
five OCR languages. The native unit test also covers an equal-length
change to the executable.

### Focus returning during another status check

In one earlier slow startup the main action was still unavailable after
two frames. Three focus refreshes were in flight. That observation
prompted a separate test. It gives no estimate of how often this
happens on a user's desktop.

Use the native main window with the real IPC bridge and Core process.
Dispatch one, three, one and three focus events to that window, with
6 ms between events in a group and 170 ms between checks. Wait for
every refresh, updated languages and enabled controls, then open and
dismiss the menu. Confirm a live display read and a settings, region
and catalog request for every event. One pair of warmup launches is
excluded in each series. All times below are in ms.

With the original UI, eight pairs comparing `b9db5ac` with `7212188`
showed the same pattern. The 16 three-event trials per build all
observed a busy snapshot. The native status poll uses a nonblocking
lock so it can return promptly while real work owns Core. A second
poll also gets that response while the first poll owns the lock. The
latest refresh won and the next scheduled probe was one second later.

Compare `7212188` with the final app in 12 more launch pairs during
standby. These
builds share the startup changes and released Core. The capture loop
does not run in this test. There are 24 measurements per group size
per build. See the [paired timings](2026-12-17-focus.csv).

| Focus sequence | Before | After |
|---|---:|---:|
| One event through menu dismissal | 61.2 / 81.1 / 84.5 | 63.6 / 85.7 / 560.7 |
| Three events through dismissal | 1085.6 / 1382.4 / 1590.5 | 123.6 / 183.4 / 238.4 |
| Three events to the last Core request | 1018.0 / 1282.1 / 1519.4 | 55.6 / 87.6 / 127.5 |
| Three events, time blocked after refresh | 1020.0 / 1031.7 / 1042.2 | 54.3 / 78.8 / 95.8 |

All 24 three-event sequences in each build showed a transient busy
state. Each pair finished sooner after the change. The median paired
gain was 962 ms. Both groups made 96 status IPCs in total, of which
50 and 48 reached Core respectively. A single focus event used one
Core request in each build. The paired median difference there was
a 1.1 ms slowdown. The slowest single event waited 479 ms before
the Core request began, with settings, region and display queries
also pending. The reply took another 69 ms.

Keep new reads independent. Serializing them delayed an available
error behind an older pending request. Waiting for just the first
response also left a 1575 ms sample. The second call took the
transport before the third response reached the UI. The current
implementation counts all in-flight reads. A successful older poll
can advance a fresh check of the latest busy status once those reads
finish. An older reply never replaces a newer status. The ordinary
timer and attempt limit still apply if the transport remains busy,
a poll hangs or all overlapping results are busy. HTTP queries keep
their existing timing.

Reproduce the out-of-order case by starting the second real IPC as
the first completes, releasing the first reply to the UI, then
sending the third IPC 6 ms later. In four paired launches (eight
groups of three events), the earlier single-response variant took
1152 / 1534 / 1534 ms versus 186 / 208 / 208 ms. Both arms made 24
Core requests. Total status IPCs fell from 40 to 32.

The [powered-panel repeat](2026-12-17-powered-focus.csv) used eight
launch pairs after one excluded pair. Single events took
62.5 / 106.9 / 106.9 versus 63.6 / 73.0 / 73.0 ms. All 16 overlapping
three-event sequences finished sooner, from 1094.7 / 1116.2 / 1116.2 to
133.6 / 170.3 / 170.3 ms. Those triples used the same 64 status IPCs
and 32 actual Core requests per build.

### Occasional long waits

In a separate six launches each of baseline, candidate and a diagnostic
candidate, repeat a single refresh 24 times. The first three follow one
another immediately. Space the rest by 20 to 210 ms. The three groups
took 64.3 / 79.7 / 489.4, 62.7 / 67.8 / 87.7 and 64.4 / 75.5 / 507.8 ms.
The two slow diagnostic refreshes received a Core reply in 50 and 48 ms
from refresh start. JS received the IPC results around 480 ms. There was
no matching long task or gap in a 22 ms JavaScript timer. A separate
thread posting work to the native UI observed delays of 463 and 447 ms.

Repeat with an independent process posting a null message to its own
message-only window and reading internal monitor metadata. Compare the
timings using a common clock. There were 480 refreshes across the 20
completed launches. All 14 refreshes above 215 ms coincided with a Windows
call over 70 ms in the separate process. The other 466 refreshes finished
in at most 91 ms. Stop the series there because two WebView2 processes
took more than 19 seconds to exit. Both subsequently exited without
intervention.

As a control, close the app and use only the independent message queue,
without display queries. Across two 65-second runs, seven of 2,713 posts
took over 75 ms. The longest took 500 ms. This shows that similar pauses
can occur outside the app. It does not identify a driver, explain every
slow startup or show that these timings occur with displays powered on.

## Live subtitle capture

Use a local 960 × 156 subtitle band at physical (1100, 1460) on a black background. Show the authored
`new-delayed` case from the [fixture](../../scripts/acceptance-delayed-ocr.ps1)
in white Arial at 56 pixels. Use the app's
`set_capture_region` with logical (550, 730, 480, 78), scale 2. After 1.6 s
call `start(true)` in the Home controller. Check the recognized greeting
and the presence of a corresponding Chinese marker on the first
`translation-update` with both fields. Wait four seconds. Call `stop()`,
check the stopped state, wait 3.9 seconds and restart. Check another
translation, stop again after 1.8 seconds and exit after two seconds.
Use eight pairs. The event timestamp excludes physical display latency.
This is a pipeline smoke test. It does not measure general translation quality.

Time each Windows Graphics Capture request from monitor validation to the
returned crop. Separate requests with a new frame from requests reusing
the last frame. Measure the main process and descendants in a separate
Home run and throughout the translation runs. Sample process counters
every 52 ms plus enumeration time. Sum private working sets or private
commit across living processes. Take the last second of idle and the last
1.2 seconds of each active and stopped phase. Use the median in each
window, then the median across launches. Peaks are sampled lower bounds.
Private working set excludes shared pages, including file-backed model
pages. These measurements do not represent total GPU memory.

### Monitor capture with the displays on

Run the real monitor path in both checkout builds. Place the authored
band on top of the internal panel and verify the fixture process at 15
points in the selection before launching. Check that the app uses that
display and scale. Exclude one warmup per build. Use four pairs in each
order. The rest of the desktop may change between frames.
See the [monitor runs](2026-12-17-powered-capture.csv).

| Live translation | Baseline | Candidate |
|---|---:|---:|
| Start to first translation | 5063 / 8241 / 8241 | 4761 / 5906 / 5906 |
| Core ready call | 4202 / 7034 / 7034 | 3994 / 5011 / 5011 |
| Model inference on the first cue | 154 / 165 / 165 | 154 / 182 / 182 |
| Running state to first cue | 634 / 696 / 696 | 563 / 620 / 620 |
| Restart to first translation | 660 / 758 / 758 | 594 / 733 / 733 |
| Stop including overlay fold | 351 / 361 / 361 | 351 / 371 / 371 |

All 32 translations passed. The first result after the app reported
running arrived sooner in all eight pairs. Restart was faster in seven.
Core readiness accounted for most of the initial wait. Only five of
eight pairs were faster from Start, so the full first-translation saving
is uncertain. The median first inference time was unchanged.

| Capture (pooled frames) | Baseline | Candidate |
|---|---:|---:|
| New frame (129 / 131 frames) | 11.15 / 23.86 / 34.31 | 2.52 / 16.35 / 25.42 |
| Map on a new frame (129 / 131 frames) | 1.89 / 5.03 / 24.67 | 1.99 / 5.25 / 7.74 |
| Mapped row copy (129 / 131 frames) | 6.45 / 8.92 / 11.72 | 0.05 / 0.19 / 0.25 |
| Reused frame (114 / 117 frames) | 0.29 / 0.46 / 0.90 | 0.31 / 0.50 / 0.59 |

New frames were faster by 8.32 ms in paired medians, with all eight
pairs faster. Reading the last frame again took about 0.03 ms longer.

| Private memory | Baseline | Candidate |
|---|---:|---:|
| App working set while running | 90.4 / 90.5 / 90.5 | 66.2 / 66.4 / 66.4 |
| App commit while running | 107.1 / 108.0 / 108.0 | 82.9 / 83.7 / 83.7 |
| App peak working set | 95.4 / 115.2 / 115.2 | 68.6 / 72.7 / 72.7 |
| Tree working set while running | 574.1 / 616.6 / 616.6 | 555.4 / 579.9 / 579.9 |
| Tree commit while running | 727.6 / 766.9 / 766.9 | 707.6 / 731.3 / 731.3 |
| Tree working set after Stop | 492.7 / 524.4 / 524.4 | 514.3 / 539.7 / 539.7 |
| Tree working set after restart | 537.7 / 552.1 / 552.1 | 514.3 / 536.5 / 536.5 |
| Tree peak working set | 658.2 / 703.8 / 703.8 | 651.9 / 680.1 / 680.1 |

App private working set fell in every pair, by a paired median of
24.25 MiB. The entire tree was smaller during translation in seven pairs.
After Stop it was larger in five pairs. App and Core medians after
Stop differed by at most 0.03 MiB. The seven WebView2 processes used
317.6 and 331.6 MiB. Both builds retained the inference worker. See
the longer checks below before interpreting the short post-stop sample.

Repeat the four-card, two-blank sequence described under repeated frames
on the powered monitor using the four-step gray cycle, with one excluded warmup per build and four
measured pairs. All 32 cards produced the expected OCR and translation
markers. None of the 16 blanks admitted a translated cue. Reader requests
fell from 390 in 390 completed crops to 324 in 427 crops. There were 101
skips followed by a further crop in the session. The longest age at a
confirmed skip was 977 ms.

| New card to expected translation | Baseline | Candidate |
|---|---:|---:|
| Second | 778 / 983 / 983 | 807 / 871 / 871 |
| Third, following a blank | 520 / 792 / 792 | 513 / 590 / 590 |
| Return to first | 530 / 827 / 827 | 483 / 609 / 609 |

These timings vary by card. Pooling them would hide the slower median on
the second one.

### Controlled window source

During display standby, monitor capture delivered only the initial frame. For a
repeatable source in this state, build two extra test binaries with the same
timing probes. For capture, change the acquisition of the item to use
[CreateForWindow](https://learn.microsoft.com/en-us/windows/win32/api/windows.graphics.capture.interop/nf-windows-graphics-capture-interop-igraphicscaptureiteminterop-createforwindow)
for a size- and process-checked fixture window. The shipped app continues to
use the selected monitor. Check six color transitions in order at both
960 × 156 and 3120 × 2080 before the trial.

Use a borderless 3120 × 2080 window and the same band coordinates. Alternate
a 45 × 45 square at (42, 42) between RGB 24 and RGB 34 (equal channels) every
40 ms for a second, then hold still for a second. Repeat throughout each
block. The square is outside the band. Keep the real Windows frame pool,
Direct3D11, OCR, NPU inference, overlay and Home controller. Exclude one
warmup per build. Run eight pairs, four in each order. This subsection measures the controlled input in display standby.

See the [paired measurements](2026-12-17-capture.csv).

| Live translation | Baseline | Candidate |
|---|---:|---:|
| Start to first translation | 4509 / 4904 / 4904 | 4283 / 8697 / 8697 |
| Core ready call | 3710 / 4098 / 4098 | 3545 / 7038 / 7038 |
| Model inference on the first cue | 152 / 155 / 155 | 152 / 182 / 182 |
| Running state to first cue | 602 / 624 / 624 | 534 / 733 / 733 |
| Restart to first translation | 625 / 719 / 719 | 564 / 725 / 725 |
| Stop including overlay fold | 339 / 344 / 344 | 338 / 358 / 358 |

All 32 translations passed the source, translation marker and NPU checks.
Running to first answer was lower in seven of eight pairs. One candidate
startup took 8.70 s including 7.04 s in Core readiness. The line appears
after many steps beyond capture. Do not extrapolate the frame saving to
time from Start to the first translation.

| Capture (pooled frames) | Baseline | Candidate |
|---|---:|---:|
| New frame (153 / 146 frames) | 9.32 / 18.90 / 23.19 | 2.18 / 11.61 / 19.85 |
| Map on a new frame (153 / 146 frames) | 1.69 / 4.37 / 6.41 | 1.73 / 4.01 / 9.56 |
| Mapped row copy (153 / 146 frames) | 5.80 / 7.27 / 9.79 | 0.06 / 0.18 / 0.36 |
| Reused frame (82 / 95 frames) | 0.24 / 0.46 / 0.61 | 0.28 / 0.57 / 1.31 |

The previous app mapped the staging texture, copied every row into a
full-screen buffer and then copied the selected region. That buffer held
24.76 MiB at this resolution. The new app retains the staging texture and
copies 0.57 MiB for the same selection. A new frame still requires the GPU
copy and a map. If the desktop is unchanged, the same texture can supply
a different selection. No CPU copy of the rest of the desktop is kept.

The native [frame tests](../../src-tauri/src/capture/frame.rs) also
exercise a padded row pitch and a real D3D11 texture. Reject an invalid
rectangle and remap the same 3 × 2 texture for valid reads. The app
checks a request before consuming the queued frame.

| Private memory | Baseline | Candidate |
|---|---:|---:|
| App working set while running | 90.5 / 90.7 / 90.7 | 66.1 / 66.5 / 66.5 |
| App commit while running | 106.8 / 107.0 / 107.0 | 82.6 / 83.5 / 83.5 |
| App peak working set | 107.6 / 115.4 / 115.4 | 68.2 / 72.5 / 72.5 |
| Tree working set while running | 552.7 / 594.5 / 594.5 | 574.0 / 594.1 / 594.1 |
| Tree commit while running | 705.8 / 747.2 / 747.2 | 727.1 / 746.3 / 746.3 |
| Tree working set after Stop | 477.5 / 514.4 / 514.4 | 483.5 / 519.2 / 519.2 |
| Tree working set after restart | 539.0 / 555.4 / 555.4 | 498.4 / 533.9 / 533.9 |
| Tree peak working set | 659.8 / 662.2 / 662.2 | 684.3 / 692.7 / 692.7 |

The immediate app benefit was clear in all eight pairs. The active tree
was smaller in only four pairs. Its sampled peak occurred **before** the
first frame in all 16 launches, by 1841 and 1800 ms at the medians.
At that point the median app footprints were 33.74 and 33.76 MiB, the
inference worker 272.24 and 272.25 MiB and all WebView2 processes 346.03
and 370.91 MiB. The later checks below distinguish peaks from sustained
use. The peaks do not isolate any particular allocation.

### Sustained monitor capture and Stop

To check the post-stop difference, repeat with the greeting held for
32 seconds after the first translation. Keep the same 1.6 s delay
before Start. Stop for 22 seconds before restarting. Use eight pairs,
half in each order. Record the roles of this profile's WebView2
processes at 16.3 s from launch. The lookup can interrupt sampling.
Do not use this series for individual frame timings. Sum private
working sets and take the median over 1.2 s windows ending at each
offset. The peak row describes the moment of the highest sampled tree
working set for each launch. GPU refers to the WebView2 process role.
All entries are medians in MiB. See the [role breakdown](2026-12-17-resident.csv).

| When | App before | App after | Tree before | Tree after | WebView2 GPU process before | After |
|---|---:|---:|---:|---:|---:|---:|
| Tree peak | 33.9 | 34.0 | 658.1 | 678.8 | 244.1 | 267.8 |
| First cue +4 s | 90.4 | 66.4 | 589.2 | 575.7 | 254.0 | 267.3 |
| First cue +12 s | 90.4 | 66.3 | 451.6 | 429.7 | 118.4 | 120.0 |
| First cue +22 s | 90.4 | 66.3 | 454.2 | 432.3 | 118.4 | 120.0 |
| First cue +32 s | 90.4 | 66.2 | 443.4 | 420.9 | 118.4 | 120.0 |
| Stop +4 s | 62.3 | 62.3 | 436.9 | 441.0 | 151.0 | 152.6 |
| Stop +12 s | 36.7 | 36.7 | 343.1 | 348.2 | 83.7 | 84.7 |
| Stop +22 s | 36.6 | 36.7 | 341.5 | 346.1 | 82.6 | 83.5 |

The tree used less private working set and private commit at 12, 22
and 32 seconds in every pair. At 32 seconds, median commit fell from
594.0 to 569.9 MiB. At the sampled peak, tree private working set
increased in seven pairs. Every peak occurred over a second before
capture began. The difference was concentrated in WebView2's GPU process.
Its counters cannot identify an individual surface.

Stopping released the app's capture buffers. At 22 seconds after Stop,
app commit was 39.19 and 39.20 MiB. The earlier 22 MiB tree difference
did not persist at that size. Three baseline launches switched OCR
processes around Stop. The new processes held about 1.6 MiB versus
36.5 MiB in processes that kept the initialized reader. None of the
eight candidate launches switched. This accounts for a difference
between individual pairs even after the overlay settled. Both builds
kept their translation worker through the short stop.

Time CPU using the interval from 1.4 s after entering the running
state until 100 ms before Stop, with 1,000 CPU ms/s representing
one busy logical processor. The Core row sums both Core processes.
See the [per-launch measurements](2026-12-17-monitor-held.csv).

| Held card over 32 seconds | Baseline | Candidate | Lower in pairs |
|---|---:|---:|---:|
| Tree CPU ms/s | 614 / 703 / 703 | 163 / 173 / 173 | 8/8 |
| Core CPU ms/s | 522 / 581 / 581 | 68 / 89 / 89 | 8/8 |
| App CPU ms/s | 46 / 58 / 58 | 29 / 35 / 35 | 8/8 |
| Crops per second | 7.09 / 7.12 / 7.12 | 7.08 / 7.12 / 7.12 | 3/8 |
| Reader requests per second | 7.09 / 7.12 / 7.12 | 0.90 / 0.90 / 0.90 | 8/8 |
| p95 gap between crops (ms) | 142.8 / 202.4 / 202.4 | 143.3 / 156.4 / 156.4 | 4/8 |
| Restart to first translation (ms) | 632 / 702 / 702 | 575 / 609 / 609 | 7/8 |

Both builds completed 1,880 crops across 16 sessions including restarts.
The candidate made 264 reader requests versus 1,880. It made all 263
required requests at session starts and after the refresh interval. Of
the other crops, 1,608 skips were confirmed by a subsequent crop and eight
were terminal. The longest confirmed reuse age was 998 ms. The median
tree CPU cost fell by 73% while the number of crops per second was
essentially unchanged. This is the result for a held subtitle.

### Peak memory during startup

The faster build also reaches Start earlier. Test how the timing of
Start affects the peak. Use the same powered monitor flow and the
same selection. Cross both builds with three timings. Start as usual
1.6 seconds after selecting the band, or ask for Start at 2.65 or 15.6
seconds after process creation. Use all six orders of the three
conditions. Run two adjacent pairs per condition per order, with one
baseline and one candidate starting first. Exclude one initial pair.
Measure the actual interval in every launch. Roles come from this
profile's WebView2 processes. Each peak is the maximum sampled tree
private working set from 250 ms before Start to the first answer.
The GPU row measures the private working set of the WebView2 GPU
process at that same instant. A positive peak-to-frame time means the
peak preceded the first frame request.

[Timing and process samples](2026-12-17-start-time.csv) include the
observed delays. Durations are in ms and sizes in MiB.

| Start after the same Home actions | Baseline | Candidate | Lower in pairs |
|---|---:|---:|---:|
| Process to Start | 2602 / 3188 / 3188 | 2338 / 2440 / 2440 | 12/12 |
| Process to translation | 7230 / 11890 / 11890 | 6839 / 7362 / 7362 | 12/12 |
| Start to translation | 4656 / 8702 / 8702 | 4504 / 4922 / 4922 | 10/12 |
| Core ready call | 3871 / 7398 / 7398 | 3746 / 4126 / 4126 | 9/12 |
| Tree at peak | 656.7 / 700.4 / 700.4 | 654.4 / 687.6 / 687.6 | 7/12 |
| WebView2 GPU process at peak | 241.7 / 281.4 / 281.4 | 243.5 / 271.9 / 271.9 | 7/12 |
| Peak to first frame | 1186 / 2737 / 2737 | 1982 / 2229 / 2229 | 6/12 |

| Start 2.65 s after launch | Baseline | Candidate | Lower in pairs |
|---|---:|---:|---:|
| Process to Start | 2660 / 2664 / 2664 | 2657 / 2665 / 2665 | 8/12 |
| Process to translation | 7233 / 8111 / 8111 | 7286 / 8512 / 8512 | 6/12 |
| Start to translation | 4575 / 5447 / 5447 | 4628 / 5855 / 5855 | 6/12 |
| Core ready call | 3785 / 4544 / 4544 | 3867 / 4992 / 4992 | 5/12 |
| Tree at peak | 660.4 / 675.7 / 675.7 | 651.9 / 668.7 / 668.7 | 9/12 |
| WebView2 GPU process at peak | 243.0 / 261.6 / 261.6 | 240.5 / 248.1 / 248.1 | 9/12 |
| Peak to first frame | 1198 / 2196 / 2196 | 2016 / 2619 / 2619 | 5/12 |

| Start 15.6 s after launch | Baseline | Candidate | Lower in pairs |
|---|---:|---:|---:|
| Process to Start | 15608 / 15612 / 15612 | 15604 / 15611 / 15611 | 8/12 |
| Process to translation | 19882 / 20757 / 20757 | 19884 / 22472 / 22472 | 5/12 |
| Start to translation | 4270 / 5151 / 5151 | 4280 / 6870 / 6870 | 5/12 |
| Core ready call | 3498 / 4289 / 4289 | 3538 / 5877 / 5877 | 4/12 |
| Tree at peak | 622.9 / 645.5 / 645.5 | 621.6 / 648.7 / 648.7 | 8/12 |
| WebView2 GPU process at peak | 213.1 / 237.4 / 237.4 | 212.3 / 233.6 / 233.6 | 7/12 |
| Peak to first frame | 1062 / 2093 / 2093 | 1876 / 2130 / 2130 | 5/12 |

All 72 peaks preceded frame acquisition. All 144 translations
passed the text checks, and restart used a different capture session.
With the same Home actions, the first translation arrived sooner from
launch in all 12 pairs. When Start occurred at the same process age,
the post-click interval was lower in six and five pairs respectively.
The 20.7 MiB peak increase in the sustained series did not reproduce
consistently. Later starts also had smaller WebView2 GPU working sets
in both builds. These observations do not establish an allocation
cause or justify delaying Start.

### Start with a saved area

Save the same selection, exit the app and relaunch. When the Home
action is enabled after two animation frames, verify the saved-area
button's bounds and hit test its center. Click it inside the app.
Do not open the language menu. Use the same timing and content checks for
the greeting, Stop and restart, with real Stop and Start button clicks.
Confirm each stop via the controller and backend. Median, p95 and maximum
below use ms for time and MiB for memory.

On the [powered monitor](2026-12-17-powered-saved.csv), run 12 pairs
after one warmup per build.

| First enabled click | Baseline | Candidate | Lower in pairs |
|---|---:|---:|---:|
| Process to button | 1055 / 1240 / 1240 | 695 / 1179 / 1179 | 11/12 |
| Process to first translation | 6587 / 8809 / 8809 | 6699 / 12120 / 12120 | 6/12 |
| Click to first translation | 5552 / 7637 / 7637 | 6013 / 10941 / 10941 | 4/12 |
| Core ready call | 4543 / 6396 / 6396 | 5020 / 9601 / 9601 | 3/12 |
| Running to first translation | 644 / 822 / 822 | 617 / 717 / 717 | 9/12 |
| Restart to translation | 680 / 1112 / 1112 | 652 / 829 / 829 | 11/12 |
| App active private working set | 90.4 / 90.9 / 90.9 | 66.2 / 66.5 / 66.5 | 12/12 |
| Tree active private working set | 593.9 / 630.6 / 630.6 | 566.5 / 584.8 / 584.8 | 11/12 |
| Tree peak private working set | 666.1 / 695.9 / 695.9 | 660.8 / 683.1 / 683.1 | 9/12 |
| Tree peak commit | 810.7 / 832.3 / 832.3 | 798.4 / 819.7 / 819.7 | 9/12 |

The saved action was available sooner in 11 pairs. End to end the
candidate was faster in six. The longest candidate launch took 12.12 s
through the first translation, including 9.60 s in Core readiness.

Repeat on the [controlled window](2026-12-17-immediate.csv) in
display standby, again excluding one warmup per build.

| First enabled click | Baseline | Candidate | Lower in pairs |
|---|---:|---:|---:|
| Process to button | 929 / 1198 / 1198 | 696 / 1180 / 1180 | 9/12 |
| Process to first translation | 5904 / 7020 / 7020 | 5702 / 6457 / 6457 | 7/12 |
| Click to first translation | 4920 / 5822 / 5822 | 5035 / 5496 / 5496 | 6/12 |
| Core ready call | 4008 / 4767 / 4767 | 4143 / 4599 / 4599 | 6/12 |
| Running to first translation | 577 / 645 / 645 | 542 / 589 / 589 | 11/12 |
| Restart to translation | 608 / 700 / 700 | 559 / 937 / 937 | 10/12 |
| App active private working set | 89.8 / 90.3 / 90.3 | 65.5 / 65.6 / 65.6 | 12/12 |
| Tree active private working set | 598.8 / 617.7 / 617.7 | 576.0 / 614.9 / 614.9 | 10/12 |
| Tree peak private working set | 670.6 / 699.1 / 699.1 | 673.0 / 694.7 / 694.7 | 5/12 |
| Tree peak commit | 809.0 / 835.7 / 835.7 | 812.1 / 839.6 / 839.6 | 3/12 |

The button was available sooner in nine pairs. Launch to translation
was lower in seven and the click to translation interval split evenly.
Restart was faster in ten.

Delay the click by 15 seconds from the first opportunity in the
same controlled setup. Use the first six [settled pairs](2026-12-17-settled.csv).
Display power changed during the second block. Rows for pairs 7 and 8
are included in the file and excluded from the standby summaries.

| Click after 15 seconds | Baseline | Candidate | Lower in pairs |
|---|---:|---:|---:|
| Click to first translation | 4375 / 4756 / 4756 | 4144 / 5936 / 5936 | 3/6 |
| Core ready call | 3487 / 3945 / 3945 | 3424 / 5067 / 5067 | 3/6 |
| Running to first translation | 581 / 606 / 606 | 542 / 614 / 614 | 4/6 |
| Restart to translation | 603 / 671 / 671 | 565 / 1034 / 1034 | 4/6 |
| App active private working set | 89.9 / 90.3 / 90.3 | 65.6 / 65.8 / 65.8 | 6/6 |
| Tree active private working set | 562.2 / 576.1 / 576.1 | 525.5 / 550.5 / 550.5 | 6/6 |
| Tree peak private working set | 618.6 / 627.5 / 627.5 | 621.7 / 624.0 / 624.0 | 3/6 |
| Tree peak commit | 758.6 / 765.3 / 765.3 | 758.3 / 761.3 / 761.3 | 4/6 |

The post-click interval was lower in three of six pairs. The lower
active working set reproduced in all six.

### Repeated frames

Profiled `90120d4` before changing recognition. Run three launches per
workload with the reviewed Core. Compare shape, all BGRA bytes and the
full OCR result of adjacent frames in memory. Keep only equalities and
timings. Of 997 requests, 994 produced observations before stop. All 429
identical pairs had identical OCR results. In the steady-background workload
273 of 291 observations repeated the previous image. Each call took
40.26 ms at the median. The reader processes used 446 CPU ms/s. The
four-step gray cycle had only 70 exact repeats in 325 observations.
Another 237 had different pixels and equal OCR. In the 64-color case,
none of 286 observations repeated. Unequal pixels always require OCR.

Compare the same build without and with a previous reading. Hold a greeting
through Start, Stop and restart as above. Separately, show four cards
including a return to the first, with a blank after the second and fourth.
Switch to the second 1.3 s after the first answer. Hold subsequent cards
for 3.1 s and blanks for 2.7 s. Check the expected source, target markers,
NPU backend and both blank states on every run. Use 56 px Consolas for the cards. Hold the background at RGB 24
or change it every 80 ms. In the four-step cycle all three channels
follow 32, 26, 17, 26. The 64-color cycle uses all combinations of
20, 23, 26 and 29 across the three channels. Time CPU in the app tree from 1.4 s after running through 100 ms
before Stop, using samples inside the interval. One fully busy logical
processor uses 1,000 CPU ms/s. Request counts cover the whole run, including
startup and restart. Stop can interrupt the last capture.

The final policy keeps one successful reading for less than one second
from the start of recognition in one capture loop. Compare width, height,
all bytes, the live reader process and the thread setting. Keep at most
2 MiB of pixels. This applies only to ordinary subtitles on the default
embedded reader. Verbose diagnostics, reader evaluation, other readers,
larger images and Translate any text still ask the reader. Reset on a
capture retry, region change, recognition failure or stop. Keep sending
every successful observation to the existing activity, band and translation
logic. Do not cache translations.

Use one excluded pair and 32 measured pairs across the four scenarios.
Add one excluded warmup for each of three builds and rotate the two builds
above plus one alternative through all six orders per scenario. This adds
24 matched comparisons. The [OCR series](2026-12-17-ocr.csv) identifies the
two designs. The rows below comprise 22, 10, 10 and 14 comparisons respectively.
Each fraction is reader requests over completed crops. CPU is in ms/s.

| Scenario | Before | After | Tree CPU/s before | Tree CPU/s after |
|---|---:|---:|---:|---:|
| Held greeting | 674/675 | 174/664 | 628 / 852 / 863 | 341 / 484 / 490 |
| Steady background | 1108/1111 | 172/1106 | 561 / 594 / 594 | 207 / 275 / 275 |
| Four-step cycle | 1102/1102 | 881/1100 | 558 / 661 / 661 | 488 / 569 / 569 |
| 64 colors | 1531/1533 | 1431/1439 | 595 / 705 / 705 | 574 / 630 / 630 |

This reduced work most on held captions. There was little opportunity
with 64 colors. The app used about 0.5 MiB more private working set in
all four workloads. One retained crop at this size is 0.57 MiB. The
additional memory is included in the full app comparison.

| Scenario | First translation | Next three cues or hot restart | Two blank transitions |
|---|---:|---:|---:|
| Held greeting before | 4505 / 5176 / 5719 | 614 / 669 / 922 | — |
| Held greeting after | 4496 / 5165 / 7167 | 562 / 645 / 667 | — |
| Steady background before | 4411 / 4702 / 4702 | 526 / 835 / 1119 | 729 / 813 / 844 |
| Steady background after | 4547 / 5181 / 5181 | 542 / 760 / 922 | 709 / 875 / 1180 |
| Four-step cycle before | 4206 / 5139 / 5139 | 546 / 912 / 921 | 713 / 810 / 1034 |
| Four-step cycle after | 4496 / 5066 / 5066 | 557 / 786 / 1196 | 737 / 799 / 815 |
| 64 colors before | 4717 / 6984 / 6984 | 555 / 990 / 1406 | 736 / 844 / 861 |
| 64 colors after | 4799 / 15716 / 15716 | 582 / 1117 / 1461 | 758 / 1054 / 1138 |

The first translation starts at the Home action. Subsequent timings
start at the card change request and end at the first matching
translation or blank event. All 112 launches passed the expected text
and blank checks. Across the 56 comparisons, time to the first answer
went from 4464 / 5719 / 6984 to 4522 / 7167 / 15716 ms. The longest
launch spent 13924 ms in Core readiness, before capture started. The
interval after readiness was 621 / 701 / 717 versus 599 / 1041 / 1447 ms.
This evidence supports a CPU reduction on repeated frames. It gives no
reliable first-answer or cue latency improvement.

There were 78 capture sessions in each arm. The candidate made a reader
request at all 331 observed starts and refresh points where a crop
finished at least a second after the previous request. There were 1,616
crops without a reader call followed by another crop in the same session.
Another 35 had no following crop. Exclude those terminal observations
from the confirmed reuse count.

The third build shared the original crop using an `Arc`. With the four-step
cycle and the 64 colors, app working set medians differed from the copy variant by
0.02 and 0.03 MiB. App CPU was higher in 11 of 12 matched comparisons.
Discard the additional ownership change.

In two further paired launches, move the selection six times per
launch. The first crop after each of 12 moves went to the reader,
including two pixel-identical changes just 18 and 115 ms after a read.
A 1920 × 296 BGRA selection made 26 requests for 26 crops. In a fault
injection build, terminate the dedicated OCR child during a held frame.
All six trials started a replacement on the next crop and produced the
expected result. These tests cover changes to geometry, the size limit
and worker loss.


## Experiments excluded from the app changes

These controls used the earlier Core 0.3.4 pin and checkout builds based
on `c9e2d8a`. They are separate from the v0.17.0 comparison.

- **Create the overlay on Start.** An eight-pair startup control omitting
  the overlay saved 37 MiB of idle private working set and 48 ms to the menu.
  A working on-demand prototype then increased Start to the native overlay
  show from 100 / 114 / 114 to 275 / 294 / 294 ms in four pairs.
  The app keeps the eager overlay.
- **Shrink the hidden overlay.** Starting at 64 × 64 cost more startup time
  in three of four pairs. In four other pairs, resizing after Home Stop
  left median app private working set within 0.02 MiB of the control. The
  next native show took 42 / 43 / 43 versus 52 / 52 / 52 ms. Both stops
  confirmed the smaller hidden size. Both shows restored monitor size.
- **Also hide the overlay WebView.** The normal hidden window keeps its
  child controller active. Use an isolated copy of the candidate and
  inspect the child controller and the owned WebView2 processes. Compare
  the current policy, hiding the child as well, and requesting
  [a low WebView2 memory target](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2_19)
  after hiding it. Run all six orders once under monitor standby. At 19 s
  the respective median tree private working sets were 190.0, 181.2 and
  173.9 MiB. Commit was 260.9, 250.2 and 250.8 MiB. The low target did
  not consistently reduce private commit beyond hiding the child.

  In a separate 365 s check per condition, Home observed 365 overlay
  heartbeats with the original policy and 300 after hiding the child.
  The longest gaps were 1.31 and 35.00 s. The latter exceeded the
  [three-second recovery threshold](../../src-tauri/src/overlay/liveness.rs).
  The test observed the heartbeat gaps. It did not attempt a restart
  or measure a reload. Discard both variants.
- **Show earlier during window restore.** In 16 pairs in standby, sampling
  geometry earlier reduced permission-to-show time from 36.67 / 41.88 / 41.88
  to 0.23 / 0.32 / 0.32 ms. Opening the menu after the click took longer
  in 15 pairs, with medians of 16.9 and 34.55 ms. The paired median
  improvement through the open picker was only 2.22 ms.
- **Change the progress animation.** Rotate the original overlay, a paused
  orbit and two compositor hints through all four positions. WebView2
  consumed 399, 405, 394 and 437 CPU ms/s during preparation. Peak private
  working sets were 683, 678, 682 and 682 MiB. Keep the existing feedback.

## Limits and next measurements

These are checkout measurements on one ARM64 laptop. They do not cover
clean-install downloads, an empty filesystem cache, first-run calibration,
GPU inference, x64 performance, Store packaging or arbitrary video.
Shipping the source Core results in a client requires a reviewed Core
release and a separate dependency update. No change to the pinned archive,
asset trust policy, calibration choices, queue, model, sampling parameters
or idle lifetime is included.

For a native x64 follow-up, repeat the paired powered Home and monitor
workloads first, with the same reviewed Core on both sides. The best
remaining latency targets on this ARM64 machine are WebView2 controller
creation and engine readiness. Measure them on the second machine before
picking a change. Validate a changing background, track the first answer
from the saved button, and separate idle memory from the sampled peak.
Run the full validation suite on the final branch before merging. The
ARM64 CPU and NPU history limit does not change x64 or GPU defaults.
