# Windows ARM64 Core readiness and prompt memory

On this machine, the first checked reply arrived 480 ms sooner at the
CPU median and 464 ms sooner on Automatic NPU. The shorter history saved
about 120 MiB per worker on the long replay. Repeating a line 120 positions
later cost about 23 ms more at the median on both backends.

These measurements use **locally built Core executables**. The [native app comparison](2026-12-17-startup-and-capture.md)
uses the official Core 0.3.5 archive on both sides. The source and release
versions both say 0.3.5. Only the local builds contain the changes measured
here. Shipping them requires a reviewed Core release and a consumer update.

The experiment IDs below identify the actual checkouts. During the study
the app adopted the 0.3.5 pin. The rebase preserved both the `core/` Git tree
and all files under `src-tauri/src/` at each step. Use these
commits on the PR to reproduce the Core runs.

| Source | Measured checkout | Equivalent checkout on the PR |
|---|---|---|
| Base | `c9e2d8a` | `b9db5ac` |
| 128 KiB reads | `2e08a13` | `7219c6a` |
| CPU readiness | `6254a69` | `849f576` |
| Prompt history | `ef173cc` | `7e69935` |
| App recovery test | `869af2d` | `6e7bafd` |
| Short OpenMP wait, reverted | `e3026b6` | `0976535` |

The baseline Core tree is `826daadb240bf9fcaef86cefcd1ae8b1cccec9f4`
and the retained tree is `9a44c4167180d8ed574189e8a6767b41fc060236`.

## Scope and environment

- Windows 11 ARM64 build 26300.10248, Snapdragon X Elite X1E80100, 31.6 GiB
  RAM, AC power, Adreno X1-85 driver 31.0.148.0. Internal screen at 200%
  and second display at 125%. Rust 1.98.1. No VM or CPU emulation.
- Sub 1 API 1 in the development profile. Use Automatic with the previously
  calibrated NPU or CPU-only mode. No screen capture or OCR in these tests.
  Use HY-MT1.5-1.8B Q4_K_M, 2048-token context, a single slot. Model SHA-256
  `4383ac0c3c8e476de98ff979c2a3f069f8c4fb385e7860cf2d28da896cc477c7`.
- Report **median / nearest-rank p95 / maximum**. Times are milliseconds
  unless specified. Memory is in MiB. Private working set measures resident
  private pages. Commit and working set including shared mappings are
  separate metrics. This is not a measure of accelerator memory.
- Leave OS file caches intact across launches. Keep all completed runs,
  including slow ones. These results do not establish performance on x64,
  GPU inference, unseen language pairs or machines under sustained load.

## Cold launch and first answer

Use release ARM64 API 1 executables built with
`cargo build --locked --release --target aarch64-pc-windows-msvc --manifest-path core/Cargo.toml --bin meowcal-core`.
Compare `c9e2d8ae3b63897c8c5267f80f764acb6458bf5c`
with `ef173ccf867384b59f4e4f4a93a4724ebc89525c`.
Run new Core processes against one isolated 0.3.5 development store with
the installed runtime, model and accelerator. Verify both executable
digests outside the timed runs. Do not download during a run.
Use `forceCpu` for CPU. For Automatic, allow one unscored calibration on
the baseline. Require the saved NPU choice on every measured launch.

1. Send `hello` for Sub 1, then `status` and check installed and not ready.
2. Time `ready` through its response. Use the worker process creation time
   to split the interval. Confirm the backend and readiness with another
   `status`.
3. Send `complete` with the authored `new-delayed` case from the
   [capture fixture](../../scripts/acceptance-delayed-ocr.ps1). Use the English no-context template from
   [the prompt router](../../src-tauri/src/llm/prompt_router.rs) with
   `Chinese` as the target label. Use temperature 0, seed 0,
   top-k 20, top-p 0.6, repeat penalty 1.05, 120-token limit, no streaming.
   Require a normal stop and a greeting. Compare reply digests as well.
   Measure launch to checked answer across **all** these steps.
4. Send `shutdown`, close stdin, verify exit and check descendants. Allow
   three seconds between runs. Use a 20 ms sampling timeout plus enumeration
   time until the ready response. Estimate CPU in the tree at the last valid
   sample. Report pre-worker memory separately from the whole tree peak.

### Verification and readiness

In three instrumented CPU runs the median asset lease and verification took
1270 ms. The runtime check took 170 ms. The 1,133,080,512-byte model took
1097 ms, including 212 ms in reads, 284 ms creating Windows buffers and
505 ms appending to SHA-256. Six buffer sizes from 64 KiB to 4 MiB ran
four times each. Model verification took 1160 ms with 4 MiB and 847 ms
with 128 KiB. All 24 checked replies had the same digest. Both versions
use the Windows provider for these checks. The smaller buffer leaves the
length and full digest checks intact.

With 128 KiB reads, six more traces per backend timed the worker log
markers and Core probes. Median model loading took 1286 ms on CPU and
1510 ms on NPU. The next successful health check followed the loaded
marker by 179 and 72 ms. The required sample then took 319 and 366 ms.
Worker timings include log delivery to the reader.

The Windows ARM64 CPU startup path now waits 125 ms between health
requests from one second until just before three seconds. It retains 500 ms elsewhere,
including the first two waits on a normal start. The checks run sequentially
against the owned local endpoint. The shared deadline, backend checks and
sample requirements remain. Automatic NPU and GPU schedules did not change.

In eight instrumented CPU pairs, this reduced time from the loaded marker
to a successful health check from 128 / 430 / 430 to 38 / 68 / 68 ms.
The median number of probes rose from three to five. A separate CPU test
ran all six orders of the following variants four times, 24 launches each.
The intermediate builds used the same 0.3.5 inputs. The last arm changed
only the CPU schedule from the middle arm. The 72 checked answers matched.

| CPU attribution | Worker creation to ready | Launch to checked answer | Peak tree private working set (MiB) |
|---|---:|---:|---:|
| 4 MiB checks | 1821 / 2325 / 2328 | 3144 / 3610 / 3665 | 1460.4 / 1460.8 / 1460.9 |
| 128 KiB checks | 1822 / 2327 / 2345 | 2760 / 3281 / 3419 | 1460.4 / 1460.8 / 1460.9 |
| 128 KiB and bounded polling | 1722 / 2022 / 2123 | 2684 / 3007 / 3078 | 1460.4 / 1460.9 / 1461.0 |

Compared with the 128 KiB control, polling shortened the worker interval
in 20/24 groups and launch to answer in 16/24. It did not reduce the
resident cost of the loaded CPU model.

### Uninstrumented results

Use 48 adjacent pairs per backend, 24 in each order, [192 launches in
total](2026-12-17-core.csv). Alternate the starting backend across four
rounds. In each round run ABBA three times then BAAB three times per backend.
All 192 responses had the same digest. Each run observed one model worker.
Take the final valid CPU and private-memory sample before the ready response.
The sample was at most 58.5 ms old. Peak memory uses all valid samples
during readiness. A separate diagnostic matched native and software SHA-256
to the manifest on two reads each of the actual model.

| Offline CPU | Baseline | Candidate |
|---|---:|---:|
| Ready request to worker creation | 1193 / 1313 / 1417 | 828 / 1048 / 1194 |
| Worker creation to ready response | 1814 / 2300 / 2456 | 1695 / 1939 / 3330 |
| Full ready request | 3009 / 3350 / 3684 | 2529 / 3111 / 4224 |
| First translation request | 98.2 / 134.6 / 171.8 | 99.7 / 148.2 / 211.8 |
| Process launch to checked answer | 3151 / 3476 / 3892 | 2671 / 3299 / 4463 |
| Core CPU during ready | 1188 / 1328 / 1359 | 828 / 1047 / 1188 |
| Tree CPU near ready | 6336 / 6734 / 7141 | 5438 / 6109 / 6188 |
| Peak Core private working set before worker (MiB) | 9.85 / 10.04 / 10.08 | 2.14 / 2.17 / 2.57 |
| Peak Core private commit before worker (MiB) | 11.01 / 11.21 / 11.24 | 3.28 / 3.32 / 3.72 |
| Peak tree private working set during ready (MiB) | 1460.4 / 1460.7 / 1460.9 | 1460.5 / 1460.9 / 1460.9 |
| Peak tree private commit during ready (MiB) | 1525.6 / 1526.0 / 1526.1 | 1525.7 / 1526.0 / 1526.1 |

| Automatic NPU | Baseline | Candidate |
|---|---:|---:|
| Ready request to worker creation | 1140 / 1562 / 1783 | 773 / 1157 / 1280 |
| Worker creation to ready response | 1972 / 2330 / 2570 | 1942 / 2234 / 2872 |
| Full ready request | 3105 / 3757 / 4242 | 2706 / 3287 / 3989 |
| First translation request | 147.2 / 172.7 / 184.2 | 147.3 / 170.5 / 182.1 |
| Process launch to checked answer | 3397 / 4064 / 4567 | 2933 / 3518 / 4286 |
| Core CPU during ready | 1203 / 1453 / 1672 | 820 / 1188 / 1203 |
| Tree CPU near ready | 3258 / 3844 / 4109 | 2867 / 3594 / 4344 |
| Peak Core private working set before worker (MiB) | 10.14 / 10.25 / 10.45 | 2.20 / 2.74 / 2.77 |
| Peak Core private commit before worker (MiB) | 11.32 / 11.70 / 11.73 | 3.61 / 4.18 / 4.20 |
| Peak tree private working set during ready (MiB) | 276.9 / 279.5 / 283.9 | 277.1 / 279.3 / 284.0 |
| Peak tree private commit during ready (MiB) | 344.4 / 351.2 / 351.3 | 344.5 / 346.7 / 351.3 |

Both backends improved launch to first answer in 46/48 pairs. The
median paired savings were 490 ms on CPU and 417 ms on NPU. The time
before worker creation fell in 48 and 46 pairs respectively. The CPU
worker interval improved in 40 pairs. Only CPU changed poll timing.

The worst CPU launch took 4463 ms on the candidate versus 3892 ms on the
baseline. The candidate spent 3330 ms between worker creation and readiness.
The host averaged 80.2% CPU during that run, compared with a median of
30.7% on each arm. This observation cannot identify a cause. Both maxima are
included. The first translation request alone showed no reliable speedup.
The whole-tree memory peaks near startup were similar. The smaller read
buffers mainly help **before** the model is loaded.

### Status without inference

In a separate 12-pair series run `hello`, six consecutive `status` requests
and `shutdown`. With the optional accelerator installed, initial status took
43.1 / 46.8 / 46.8 versus 24.5 / 26.5 / 26.5 ms. The next 60 calls per build
took 40.2 / 44.3 / 44.7 versus 22.0 / 23.7 / 24.8 ms. Each still read
30.29 MiB. All response fields matched. In one additional process per
build, adding an unexpected file in the private accelerator directory
changed the reported download size from 0 to 112,588,240 bytes. Removing
it restored the exact original response in the same process. No cached
success or skipped validation was used.

## Translation memory

Use authored cases from
[`round2/dialogue.tsv`](../../evals/ocr-readers/round2/dialogue.tsv) in file order.
Send the app's no-context template through API 1, target English for Japanese,
Korean and French. For English input use the Chinese template and target
simplified Chinese. Match the app's temperature 0.7, top-k 20, top-p 0.6,
repeat penalty 1.05 and 120-token budget. Pin seed 0 for comparison. Warm
once with an authored greeting and submit one request at a time. Record
completion, target script, output digest and tokens. Check the same worker
survives. Record its private working set and commit after warmup, every eight
requests and four seconds after the last group. Keep the whole core process
tree separate from the worker. No OCR, network or screen input in this test.

### What held the memory

Repeating the eight cases from [the launch benchmark](../../scripts/benchmark_launch.py) five times
at 2 s spacing gave a stable working set after the second group. The NPU
worker used 92.3 MiB and CPU 1469.1 MiB after 40 calls. That test missed
growth with **different** prompts. On the saved NPU choice, 40 English
lines into Chinese stayed within 79.7–79.8 MiB at the five sample points.
The first 32 Japanese lines into English raised private working set from
81.2 after warmup to 90.7, 102.3, 116.9 and 127.6 MiB. The test paused
there for investigation. With the historical prompt cache off the same
32 answers matched at 77.6–77.7 MiB. Each run kept one worker.

For a longer check, use the 40 lines each of Japanese, Korean and French
in that order, then repeat the first 40 Japanese lines. Start requests at
least one second apart. After 160 completions the default NPU worker had
91 prompt states totaling 168.0 MiB in its own log. Its private working
set grew 165.2 MiB to 246.6 MiB. The 8192 MiB setting is a ceiling.
The log also reported a 2048-token context. There was no evidence of
unbounded growth.

### Selecting the history budget

Use the 40 Japanese and 40 Korean lines. In each group of 20, replay
the first four, then the last four, in order. This gives 112 requests
with 16 repeats at each distance of 20 and 8, at least 650 ms apart.
For the pilot, vary only `LLAMA_ARG_CACHE_RAM` in the isolated Core
process. Compare to the default within **each backend**. The runtime's
verbose log supplies the memory audit. The extra RAM history is separate
from reuse of the current prompt prefix.

| Backend and history | End private working set (MiB) | All 112 (ms) | Repeat after 20 (ms) | Repeat after 8 (ms) | Cached tokens | Same as control |
|---|---:|---:|---:|---:|---:|---:|
| NPU default | 203.7 | 220 / 292 / 341 | 161 / 245 / 245 | 208 / 292 / 292 | 1754 | 112 |
| NPU off | 78.2 | 223 / 307 / 362 | 211 / 269 / 269 | 232 / 340 / 340 | 1458 | 109 |
| NPU 16 MiB | 91.4 | 220 / 291 / 338 | 215 / 266 / 266 | 209 / 296 / 296 | 1609 | 111 |
| NPU 48 MiB | 124.3 | 221 / 293 / 341 | 161 / 247 / 247 | 220 / 317 / 317 | 1754 | 112 |
| CPU default | 1582.2 | 269 / 460 / 891 | 231 / 891 / 891 | 283 / 515 / 515 | 1732 | 112 |
| CPU off | 1454.8 | 180 / 355 / 482 | 173 / 382 / 382 | 228 / 411 / 411 | 1458 | 107 |
| CPU 16 MiB | 1468.6 | 260 / 434 / 679 | 213 / 476 / 476 | 238 / 367 / 367 | 1596 | 109 |
| CPU 48 MiB | 1501.5 | 168 / 319 / 454 | 129 / 214 / 214 | 156 / 231 / 231 | 1732 | 112 |

The default itself produced a different answer from the first occurrence
on three NPU repeats. With history off each of those matched the original
first occurrence. These are differences in sampled text. Script and stop
checks alone do not establish translation quality.

The 48 MiB limit retained the exact number of cached and evaluated tokens
on both backends in this test. It was the smallest tested setting to match
all 112 control answers on both. The single process per row makes timing
differences here provisional. CPU startup alone ranged from 2.5 to 4.2 s
across these arms. The balanced repetitions below are the performance check.

### Repeated runs with the compiled limit

Repeat each build four times per backend, alternating order ABBA and
BAAB. The following tests use the compiled arguments with no cache or
logging overrides. [Per-run measurements](2026-12-17-dialogue.csv) include
the count of paired, byte-identical answers and sampled worker memory.
Use all four repetitions of every position for timing. CPU seconds count
all threads, from just after warmup until the final sample.

| NPU short repeats | Baseline | Candidate |
|---|---:|---:|
| End private working set (MiB) | 203.9 / 203.9 / 203.9 | 123.2 / 124.2 / 124.2 |
| End private commit (MiB) | 268.7 / 268.8 / 268.8 | 188.8 / 188.9 / 188.9 |
| End working set incl. shared pages (MiB) | 1797.3 / 1797.4 / 1797.4 | 1716.7 / 1717.8 / 1717.8 |
| Initial private working set (MiB) | 81.2 / 81.9 / 81.9 | 80.7 / 82.0 / 82.0 |
| Worker CPU during sequence (s) | 23.1 / 23.6 / 23.6 | 23.0 / 23.4 / 23.4 |
| Translation, all (ms) | 220.4 / 292.3 / 351.7 | 219.5 / 291.4 / 342.1 |
| Translation, new (ms) | 240.2 / 293.4 / 351.7 | 239.4 / 291.9 / 342.1 |
| Translation, after 20 (ms) | 171.5 / 244.0 / 266.5 | 161.1 / 243.5 / 244.8 |
| Translation, after 8 (ms) | 215.5 / 292.1 / 307.3 | 208.9 / 292.1 / 317.6 |
| Cached input tokens per run | 1754 / 1754 / 1754 | 1754 / 1754 / 1754 |
| Evaluated input tokens per run | 833 / 833 / 833 | 833 / 833 / 833 |
| Output tokens per run | 844 / 844 / 844 | 844 / 844 / 844 |

| CPU short repeats | Baseline | Candidate |
|---|---:|---:|
| End private working set (MiB) | 1582.0 / 1582.1 / 1582.1 | 1501.4 / 1501.4 / 1501.4 |
| End private commit (MiB) | 1645.3 / 1645.3 / 1645.3 | 1564.5 / 1564.6 / 1564.6 |
| End working set incl. shared pages (MiB) | 2678.1 / 2678.2 / 2678.2 | 2597.5 / 2597.5 / 2597.5 |
| Initial private working set (MiB) | 1456.9 / 1458.6 / 1458.6 | 1457.6 / 1458.7 / 1458.7 |
| Worker CPU during sequence (s) | 292.6 / 301.7 / 301.7 | 287.2 / 300.0 / 300.0 |
| Translation, all (ms) | 231.3 / 783.0 / 2554.9 | 184.7 / 394.8 / 654.0 |
| Translation, new (ms) | 229.2 / 709.1 / 1803.4 | 184.7 / 394.8 / 553.0 |
| Translation, after 20 (ms) | 224.5 / 1186.8 / 2554.9 | 165.4 / 379.5 / 654.0 |
| Translation, after 8 (ms) | 236.5 / 683.7 / 2398.8 | 207.1 / 392.0 / 468.4 |
| Cached input tokens per run | 1732 / 1732 / 1732 | 1732 / 1732 / 1732 |
| Evaluated input tokens per run | 855 / 855 / 855 | 855 / 855 / 855 |
| Output tokens per run | 882 / 882 / 882 | 882 / 882 / 882 |

All 448 paired replies per backend matched. All requests stopped normally
and had at least one character in the target script. Caching and evaluation
counts were unchanged. NPU latency was close. On CPU the per-run median
changed by −126, −317, +108 and +13 ms. The aggregate CPU tail includes
a slow baseline run. The memory saving held in all four pairs. CPU
inference speed did not consistently improve.

### Repeats after 120 requests

For the same 160-request sequence as above, repeat four times per build
and backend in BAAB then ABBA order. Use 120 fresh positions and 40 repeat
positions per run. The total per build is 640 requests per backend.

| NPU extended replay | Baseline | Candidate |
|---|---:|---:|
| End private working set (MiB) | 246.5 / 246.6 / 246.6 | 126.1 / 126.1 / 126.1 |
| End private commit (MiB) | 311.4 / 311.6 / 311.6 | 190.8 / 190.8 / 190.8 |
| End working set incl. shared pages (MiB) | 1840.0 / 1840.1 / 1840.1 | 1719.5 / 1719.6 / 1719.6 |
| Initial private working set (MiB) | 82.0 / 82.1 / 82.1 | 81.7 / 82.2 / 82.2 |
| Worker CPU during sequence (s) | 33.3 / 33.3 / 33.3 | 34.1 / 34.1 / 34.1 |
| Translation, all (ms) | 219.0 / 290.7 / 355.4 | 219.5 / 290.9 / 342.4 |
| Translation, new (ms) | 220.8 / 291.1 / 355.4 | 219.5 / 290.3 / 339.3 |
| Translation, after 120 (ms) | 196.1 / 244.3 / 314.0 | 219.0 / 291.1 / 342.4 |
| Cached input tokens per run | 2371 / 2371 / 2371 | 2116 / 2116 / 2116 |
| Evaluated input tokens per run | 1260 / 1260 / 1260 | 1515 / 1515 / 1515 |
| Output tokens per run | 1192 / 1192 / 1192 | 1192 / 1192 / 1192 |

| CPU extended replay | Baseline | Candidate |
|---|---:|---:|
| End private working set (MiB) | 1621.8 / 1621.9 / 1621.9 | 1501.9 / 1502.0 / 1502.0 |
| End private commit (MiB) | 1685.1 / 1685.2 / 1685.2 | 1564.9 / 1565.0 / 1565.0 |
| End working set incl. shared pages (MiB) | 2717.9 / 2717.9 / 2717.9 | 2598.0 / 2598.1 / 2598.1 |
| Initial private working set (MiB) | 1458.5 / 1458.7 / 1458.7 | 1458.2 / 1458.4 / 1458.4 |
| Worker CPU during sequence (s) | 405.9 / 407.7 / 407.7 | 408.3 / 411.5 / 411.5 |
| Translation, all (ms) | 150.4 / 203.4 / 309.1 | 157.8 / 250.6 / 629.5 |
| Translation, new (ms) | 153.7 / 203.1 / 309.1 | 156.3 / 235.2 / 286.3 |
| Translation, after 120 (ms) | 139.0 / 210.3 / 271.5 | 162.6 / 273.4 / 629.5 |
| Cached input tokens per run | 2349 / 2349 / 2349 | 2112 / 2112 / 2112 |
| Evaluated input tokens per run | 1282 / 1282 / 1282 | 1519 / 1519 / 1519 |
| Output tokens per run | 1237 / 1237 / 1237 | 1237 / 1237 / 1237 |

All 640 baseline and candidate pairs on each backend matched, with
normal stops and a target-script character in every answer. The last
40 positions needed 254 more evaluated input tokens on NPU and 236
more on CPU per run. Each needed one more token in the first 120.
The savings came with a consistent replay cost in all four pairs on both
backends. Compare the latency for the same cue after a long gap with the
usual case of new text.

The three CPU candidate replays above 300 ms were adjacent, at positions
146–148 of the first run. No other candidate replay exceeded 300 ms.
Baseline replay had no such request. Keep all samples in the comparison.
The difference in cache reuse is measurable. The cause of that particular
cluster is uncertain.

In one NPU pilot with history disabled, end private working set was
77.7 MiB. All 160 responses matched. New content took 236 / 312 / 339 ms
versus 226 / 292 / 339 ms with the default. Replay took
230 / 291 / 339 ms versus 197 / 260 / 305 ms. Disabling history also
missed some of the nearer repeat results above.

### Larger CPU history limits

To test the trade-off, use `6254a69a7cdd05157b9b24230832c276bbfe220a`
on CPU. Change only the historical prompt limit via
`LLAMA_ARG_CACHE_RAM`, with normal logging. Run the same 160 requests
at 48, 96, 144 MiB and the default, then reverse that order. PWS here
means private working set. The token counts cover the last 40 requests
of each run. The timing columns pool both runs.

| CPU budget (MiB) | Runs | End PWS (MiB) | Input evaluated on replay | Replays needing one token | Fresh (ms) | Replayed (ms) |
|---|---:|---:|---:|---:|---:|---:|
| Default | 2 | 1622.0 / 1622.0 / 1622.0 | 148 | 26 | 153.8 / 200.1 / 276.5 | 144.7 / 216.2 / 254.2 |
| 48 | 2 | 1501.9 / 1502.0 / 1502.0 | 384 | 0 | 154.9 / 210.8 / 371.0 | 154.3 / 230.9 / 270.6 |
| 96 | 2 | 1550.7 / 1550.8 / 1550.8 | 384 | 0 | 152.9 / 201.8 / 286.5 | 155.0 / 246.1 / 266.2 |
| 144 | 2 | 1598.3 / 1598.4 / 1598.4 | 381 | 0 | 151.8 / 199.8 / 275.9 | 154.4 / 244.2 / 268.7 |

All 1,280 outputs matched the same positions of the original CPU run.
Across all 160 positions the default measured 152 / 209 / 276 ms and
48 MiB measured 155 / 214 / 371 ms. The larger limits added 49 and
96 MiB over the 48 MiB worker and recovered at most three input tokens
per replay block. Keep the 48 MiB default for this workload. It preserves
the short repeats with less resident state. The original default was
faster on the distant repeats in this test.

### Low-growth control

Use all 40 English inputs into Chinese at two-second spacing with a
fresh worker for each build and backend. End private working set changed
from 79.7 to 79.5 MiB on NPU and 1456.8 to 1456.7 MiB on CPU. Latency
was 217 / 264 / 312 versus 224 / 265 / 313 ms on NPU and 136 / 173 / 185
versus 138 / 167 / 179 ms on CPU. All outputs matched. Only one run
per condition was made. This control showed no material saving.

### Switching translation direction

With the same worker, send 40 Japanese lines into simplified Chinese,
40 English lines into simplified Chinese, 40 simplified Chinese lines
into English and the original 40 Japanese lines into simplified Chinese.
Use the Chinese no-context template from the app in both directions.
Keep the same model, seed, token budget and one-second spacing. Run ABBA
on NPU and BAAB on CPU. Each backend has two pairs of launches and
320 paired responses, including 80 distant repeats.

| Switch sequence | Baseline | Candidate |
|---|---:|---:|
| NPU end private working set (MiB) | 99.5 / 99.5 / 99.5 | 99.4 / 99.4 / 99.4 |
| NPU all (ms) | 226.4 / 301.6 / 395.0 | 219.3 / 289.0 / 384.6 |
| NPU after 120 (ms) | 218.9 / 267.8 / 284.3 | 218.1 / 267.3 / 288.1 |
| CPU end private working set (MiB) | 1474.9 / 1474.9 / 1474.9 | 1475.0 / 1475.1 / 1475.1 |
| CPU all (ms) | 157.0 / 221.2 / 343.8 | 152.0 / 207.7 / 289.4 |
| CPU after 120 (ms) | 162.3 / 217.8 / 241.8 | 151.9 / 204.9 / 240.0 |

All 640 response pairs matched, stopped normally and contained the
target script. Both builds used the same number of cached and evaluated
tokens within each backend. These sequences did not reproduce the
large memory savings seen when translating Japanese, Korean and French
into English. The historical state retained by the particular workload
matters. With only two pairs per backend, do not infer a speedup.

The four workloads in the [dialogue data](2026-12-17-dialogue.csv)
cover 44 worker launches and 2,896 paired completions. All pairs had
the same response digest within the same backend and request position.
That comparison does not guarantee identical sampling on other inputs.

### Worker logging

The bounded cache produced more worker diagnostics. With normal log levels,
the 112-request runs added 43 prompt-cache records per worker. The 160-request
runs added 96 on NPU and 97 on CPU. In a separate 40-line Japanese probe,
seven eviction messages occupied 805 bytes on NPU and eight occupied 920
bytes on CPU before the app added log metadata. The messages described
oldest-entry removal and size. No exact test line appeared in those messages.
The control runs emitted none. No diagnostics were suppressed.

### Long CPU timeouts and recovery

Use the release library test
[`native_cpu_timeout_recovery`](../../src-tauri/src/llm/managed_cpu_tests.rs)
in the Sub 1 source-candidate build at
`869af2d009c9a64df915c74f631ca01fbfeab302`. Point both
`MEOWCAL_CORE_TEST_STORAGE` and `MEOWCAL_CPU_TEST_STORE` at the isolated
installation. Set `MEOWCAL_CORE_EXECUTABLE` to the verified release-mode
source build under test. Run the ignored test with `--nocapture`. Each fresh
process starts with a 35-character control. It alternates two deliberately
long cues, adding a sequence number, and immediately checks one of three
short translations after each. It stops after eight real timeouts or
24 attempts. Compare the **first eight attempts** of each run to avoid
biasing the measured timeout rate. Count recoveries separately across
the full runs.

In four completed pairs of baseline versus the retained Core, 28/32 and 30/32
long cues timed out. Both arms recovered all 32 times. One additional
baseline run timed out on the initial control after 4620 ms. It had no
long cues. The rerun supplied the missing baseline sequence.

To isolate the history limit, compare `6254a69` and `ef173cc` using the
same test executable in ABBA, BAAB, BAAB and ABBA order. All 16 controls
passed. The process tree was sampled every 250 ms plus enumeration time.
The memory comparison covers the same first 40 seconds after launch.
The shortest complete sequence lasted 49 s.

| CPU recovery check | Original history | 48 MiB |
|---|---:|---:|
| Timeouts in first eight attempts per launch | 38/64 | 37/64 |
| Long cue including timeout (ms) | 4603 / 4614 / 4615 | 4604 / 4615 / 4617 |
| Following short cue, first eight (ms) | 593 / 1742 / 1896 | 580 / 1756 / 1984 |
| Valid responses after a timeout, full sequences | 64/64 | 64/64 |
| Peak private working set of test tree, first 40 s (MiB) | 2118.4 / 2141.8 / 2141.8 | 2081.5 / 2083.3 / 2083.3 |
| Peak private commit of test tree, first 40 s (MiB) | 2249.7 / 2272.1 / 2272.1 | 2212.1 / 2213.4 / 2213.4 |

The peak includes the single-thread recovery worker and test harness.
Both memory counters fell in eight pairs. The first recorded eviction
came after three or four long/short pairs. Among the same 64 long cues,
12 timed out only on the old setting and 11 only on the new one. This
test found no consistent change in timeout rate. The CPU still struggles
with these long inputs. No deadline or recovery policy changed.

## CPU time after a reply

Eight-thread CPU translation used hundreds of CPU seconds on a 160-line
test even though typical requests finished in a fraction of a second.
Measure the time of the worker alone with Windows `GetProcessTimes`.
Read its user plus kernel time just before each request, at the reply
and again 25, 50, 100, 150, 250, 500 and 750 ms later. These are sums
over all threads. A scatter of zeros at the shortest intervals can
reflect timer granularity. The full-sequence counter difference includes
work between requests. No battery or energy measurement was made.

Use the first 16 Japanese cases from the replay above. Start requests 1.5 s
apart. Wait 1.1 s after the warmup, verify the same worker on every cue and
sample again four seconds after the last interval. In two launches per
backend at `ef173cc`, 52.5% of measured CPU time on the CPU worker and
0.2% on NPU fell between reply and +750 ms. Median CPU consumption after
a CPU reply accumulated to 328 ms by +50 ms, 1094 by +150 and 1422 by
+250, unchanged at +750. The next four seconds of idle time added at most
0.02 s. The worker loaded the shipped `libomp140.aarch64.dll`.

Changing only `llama-server --poll` to 0, 1 or 5 in a development build
left 48–51% of CPU time after replies over two launches per setting.
Discard this change. The [OpenMP runtime](https://openmp.llvm.org/design/Runtimes.html#kmp-blocktime)
has a separate wait after parallel work. With the same unmodified Core,
change only `KMP_BLOCKTIME` for one test process. Run the default, 5, 1,
20 and 0 ms, then reverse the order. The zero-wait case increased median
latency from 160 to 319 ms. At 20 ms CPU time was 22.26 s per sequence,
versus 20.28 and 20.14 s for 1 and 5 ms. Repeat all six orders of the
three settings below. Each setting produced 96 replies identical to the
control. The 1 ms setting reduced CPU time in all six comparisons.

| Wait (ms) | Sequence CPU (s) | Single request (ms) | CPU share after reply |
|---|---:|---:|---:|
| Inherited default | 41.87 / 42.05 / 42.05 | 159 / 260 / 283 | 53.30% |
| 5 | 20.20 / 20.61 / 20.61 | 162 / 259 / 282 | 2.47% |
| 1 | 19.34 / 20.08 / 20.08 | 157 / 258 / 293 | 0.09% |

The 1 ms result did not transfer cleanly to long input. The first build
(`e3026b69cc04b127b7041a55c7657e2f32fb2e95`) used 19.90 versus
42.12 CPU seconds per sequence across eight pairs. The median reply
took 163 versus 164 ms and 128/128 matched. With the native CPU recovery
test described above, the first eight long cues in each launch hit the
deadline **47/64** times at 1 ms versus **41/64** in the control. Two
pairs accounted for the excess, while the last four pairs favored 1 ms
by two cues. The next short cue passed in each of the 64 actual timeout
recoveries per setting.

To see the underlying completion times, repeat the same 35-character
control and eight numbered long/short pairs through Core. Use the app's
Chinese template targeting English, seed 0 and a **diagnostic** 20 s
request budget. This leaves the app deadline unchanged. Issue the
next request as soon as the previous one has been checked. Use four
launches per setting, one in each position of four groups. All responses
matched the control with the same 891 output tokens across the eight
long cues per run. The timed segment goes from sending the request
to the Core reply. It excludes the app and any timeout handling.

| Wait | Long cue (ms) | Within 4600 ms | Next short cue (ms) |
|---|---:|---:|---:|
| Default | 4732 / 6621 / 7962 | 12/32 | 175 / 291 / 303 |
| 1 ms | 4899 / 6287 / 6637 | 8/32 | 185 / 234 / 234 |
| 5 ms | 4966 / 5877 / 6127 | 8/32 | 184 / 216 / 222 |
| 20 ms | 4558 / 5767 / 6105 | 18/32 | 169 / 219 / 228 |

Decoding took 4262 ms at the default median. Launch variation was
large. Retest 20 ms in a compiled build with the original timeout.
The 16-line sequences took 21.79 CPU seconds instead of 42.08 in eight
pairs. Median latency changed from 161 to 166 ms. Long-cue timeouts
rose from 49/64 to 55/64. There were six extra timeouts in positions
one to four and none in positions five to eight. In both cases all 64
short translations after a timeout passed. The diagnostic results at
20 ms did not hold with the app's deadline. Discard the shorter waits.

A 100 ms trial using the original binary reduced CPU time from 42.10 to
30.70 s over four paired 16-line replays. The median latency was 165
versus 163 ms with 64 matching replies. For the compiled version,
double the long-cue test to 16 launch pairs. Reverse the order in the
second half.

That final control used the same app test, this time with 128 comparable
long cues per build. Timeouts rose from 53 to 60 in the first half and
from 53 to 57 in the second. Overall they rose from 106/128 to 117/128.
Six cues timed out only with the original wait, 17 only with the proposed
one. All 128 first short cues after timeouts on each arm still passed.
The controls differ across batches, so compare only within each trial.

The combined risk to long cues outweighed the short-cue CPU reductions.
The final source restores the previous OpenMP policy. **None** of those
CPU reductions count toward the result.

## Other experiments

- **Direct Windows CNG calls.** In eight uninstrumented pairs the 512 KiB
  version reduced median Core readiness by another 49 ms (1.8%) relative
  to the 128 KiB Windows reader. It added native handle management and
  increased peak private working set before worker creation in all pairs.
  Keep the simpler existing provider.
- **Model memory.** On the same Windows ARM64 CPU worker, change only one
  setting per run. Use the eight cases in `scripts/benchmark_launch.py` at
  two-second spacing after one warmup, first in forward and then in reverse
  configuration order. With repacking off, median end private working set
  fell from 1466.6 to 585.1 MiB. Latency increased from 212 / 298 / 298 to
  225 / 331 / 331 ms and one of eight answers changed in both runs. Using
  load mode `none` reduced the working set including shared
  pages from 2562.7 to 1681.1 MiB, but raised private working set to 1660.8 MiB
  and private commit from 1529.6 to 1722.0 MiB. Keep the ordinary CPU policy
  for both settings.
- **More aggressive health polling.** A first CPU trial polled every 100 ms
  after 500 ms until 3 s. Median probes rose from three to nine in diagnostics.
  Across 12 uninstrumented pairs the median to first response went from 2776 to
  2698 ms, but the maximum went from 3334 to 3399 ms. The final narrower
  window used fewer requests.
- **Skipping the empty worker warmup.** Four traces per backend measured the
  interval from the empty warmup log message to prompt-cache initialization
  at 95 / 101 / 101 ms on CPU and 322 / 344 / 344 ms on NPU. Removing the
  log interval did not remove the remaining work. In 12 CPU pairs, launch
  through first answer changed from 2675 / 2807 / 2807 to 2654 / 2774 / 2774 ms
  with only five wins and a 52 ms paired median slowdown. Peak private
  working set stayed at 1460.5 MiB. Keep CPU warmup.

  In the first 12 NPU pairs, 11 first answers arrived sooner without
  the warmup. With 24 more pairs in reversed block order, only 13 did.
  The replication moved launch to first answer from 2935 / 3319 / 3329 to
  2927 / 3183 / 3370 ms, with a paired median gain of 9.6 ms. Across all
  36 pairs, worker creation to ready fell from 1934 / 2226 / 2228 to
  1913 / 2022 / 2116 ms. End to end was 2937 / 3401 / 3489 versus
  2914 / 3285 / 3370 ms, with first request p95 rising from 170 to 184 ms.
  The small end-to-end gain did not hold up consistently. Keep NPU warmup.

- **Verify the model and runtime concurrently.** Compare the retained
  tree with a temporary build that joins the two real verifications under
  the same lease. Both wait for every started check and report the runtime
  error first. In eight pairs per condition after one warmup, both returned
  the same result for complete inputs and each missing component. For
  failure tests, replace only the in-memory path to that component with
  a nonexistent path in the isolated store. Measure elapsed time around
  verification and process read bytes with `GetProcessIoCounters`.

  | Verification input | Sequential ms | Concurrent ms | Sequential / concurrent MiB read |
  |---|---:|---:|---:|
  | Complete | 962 / 1092 / 1092 | 854 / 1144 / 1144 | 1133.6 / 1133.6 |
  | Missing runtime archive | 0.07 / 0.13 / 0.13 | 878 / 931 / 931 | 0 / 1080.6 |
  | Missing executable | 9.87 / 10.60 / 10.60 | 813 / 882 / 882 | 12.3 / 1092.9 |
  | Missing runtime directory | 10.62 / 11.23 / 11.23 | 1071 / 1132 / 1132 | 12.3 / 1092.9 |
  | Missing model | 116 / 128 / 128 | 116 / 127 / 127 | 53.0 / 53.0 |

  On the real Core protocol, repeat one cold launch and the same seeded
  first answer in 12 pairs per backend after one warmup per build. With
  the concurrent build, time to first answer on CPU went from
  3301 / 7285 / 7285 to 3099 / 5470 / 5470 ms, with a 59 ms paired median
  saving and seven wins. On NPU it went from 3297 / 3639 / 3639 to
  3530 / 3846 / 3846 ms, with a 142 ms paired median slowdown and two
  wins. All output hashes matched within each backend. Peak private
  working set before worker creation rose by 0.31 and 0.27 MiB in
  paired medians. These were separate runs with variable desktop load.
  Keep sequential verification. It avoids a full model read on runtime
  failure and the concurrent build showed no reliable end-to-end gain.

## Separate OCR experiment excluded from this branch

The dedicated reader process stayed resident after Stop. At two threads,
six baseline processes used a median 1.54 MiB of private working set
after the handshake, 36.37 after initialization, 43.81 after replay and
36.33 after four seconds idle. Isolate model loading with RTen 0.28.0
and count live allocations by size before and after loading the detector
and recognizer. The sizes of all 129 FP32 tensors of at least 4 KiB
matched live allocations totaling 30,729,176 of 32,580,175 added bytes.
This size match suggested measuring the effect of borrowing weights.

From the same Core tree as `7e69935`, test a temporary build that moves
raw FP32 initializers into four-byte-aligned arrays inside the executable.
Reference them by offset through RTen's `external_data_static`. Verify
the pinned model hashes and restore the tensors before comparing the
serialized graphs. Run the built-in PP-OCRv6 reader on the five
[authored frames](../../scripts/benchmark_ppocr_replay.py) in order.
Use fresh API 1 processes and a four-second idle after four passes.
Exclude the initial pair and the first pass from warm timings. Alternate
ABBA and BAAB for 16 pairs per thread count. Compare full parsed responses
including locations and confidence. All 1,280 responses matched the
reference. Timings use 48 warm calls per case and build.

| Threads | Measure | Inline | Borrowed |
|---|---|---:|---:|
| 2 | Idle private working set | 36.35 | 6.70 |
| 2 | Idle working set including shared pages | 77.74 | 48.14 |
| 2 | Warm English | 50.04 / 53.09 / 55.81 | 54.09 / 56.66 / 57.95 |
| 2 | Warm Chinese | 40.83 / 44.15 / 46.75 | 44.04 / 46.97 / 53.08 |
| 4 | Idle private working set | 38.56 | 8.89 |
| 4 | Warm English | 34.21 / 35.20 / 47.96 | 36.98 / 39.10 / 40.54 |
| 4 | Warm Chinese | 28.48 / 29.95 / 32.83 | 30.78 / 32.64 / 35.07 |

In a separate instrumented run with six orders and 30 warm English
calls per layout, median process page faults per request rose from
1,787 to 4,944. These counters include soft faults. The increase persisted
with 64-byte alignment and prepacking. In another eight orders, limiting
sharing to tensors of at least 512 KiB still yielded 4,501 faults versus
1,707 inline. Neither layout demonstrated a reliable solution.

Finally compare the two versions with a third using the same borrowed
weights and [mimalloc 0.1.52 in secure mode](https://docs.rs/mimalloc/0.1.52/mimalloc/).
Use two threads, one excluded triplet and all six orders. The 18 warm
English calls per arm took 53.5 / 59.9 / 59.9, 55.5 / 69.9 / 69.9 and
51.9 / 58.3 / 58.3 ms respectively. Median private working sets after
four seconds idle were 36.35, 6.71 and 119.55 MiB. Keep the original
reader and allocator. Neither experiment changes the model or dependencies
on this branch.
