# ARM64 CPU cancellation and the following subtitle

This report measures the fixed single-worker policy. [Adaptive CPU scheduling and release replay](2026-12-04-arm64-adaptive-cpu.md) covers its successor.

On a Snapdragon X Elite, the first short subtitle after a real CPU timeout translated in 32 of 32 trials. The app used its existing 4.6-second inference budget and 5-second pipeline deadline. The next translation took 797 ms at the median, 894 ms at p95 and 1,007 ms at maximum.

## Release replay

Tested checkout code at `fb2be7a56e8532929220618256cff67505d77d0b` on Windows ARM64 build 26300, Snapdragon X Elite X1E80100 (12 cores, 32 GB RAM), Adreno X1-85 driver 31.0.148.0. The optimized app library used the development profile, the source-candidate Core, the installed llama.cpp b10155 runtime and HY-MT1.5-1.8B-Q4_K_M. Display scaling, OCR and overlay rendering do not participate in this headless test. The translation manager used the managed local backend with mock fallback disabled.

Each replay started a fresh CPU Core. A 35-character control first had to produce an English translation. The test then alternated two authored long Chinese cues with three short controls. It submitted the first short cue immediately when the preceding call returned and checked the expected English answer, the producing backend, the 5-second outer deadline and the Core PID. Only a genuine long-cue timeout counted as a recovery trial. No wait or restart separated the two requests.

| Run | First short translations after timeout | Short cue p50 / p95 / max (ms) | 35-character control (ms) |
| --- | ---: | ---: | ---: |
| Default scheduling, first run | 8/8 | 803 / 856 / 856 | 2,478 |
| Process restricted to three logical cores | 8/8 | 811 / 1,007 / 1,007 | 3,318 |
| Default scheduling, second run | 8/8 | 757 / 797 / 797 | 2,154 |
| Default scheduling during repository verification | 8/8 | 799 / 846 / 846 | 2,390 |

Across the four runs the app observed long-cue timeouts at 4,601–4,616 ms. From the server’s cancellation log to release of the same task ID, the median was 33 ms, p95 was 62 ms and the maximum was 144 ms. Timing percentiles use the median and nearest-rank p95. A process sweep followed each replay. [All 32 pairs](2026-12-04-arm64-cpu-cancellation.csv)

## Why cancellation took seconds

In b10155, the HTTP response reader logs cancellation and puts a cancel task at the front of the queue. The inference thread drains that queue between slot updates. An update calls `llama_decode` on a logical batch before the next queue check. The CPU backend also synchronizes workers inside a graph. [Response reader](https://github.com/ggml-org/llama.cpp/blob/b10155/tools/server/server-queue.cpp#L440-L456) · [Queue loop](https://github.com/ggml-org/llama.cpp/blob/b10155/tools/server/server-queue.cpp#L143-L163) · [Slot cancellation](https://github.com/ggml-org/llama.cpp/blob/b10155/tools/server/server-context.cpp#L2416-L2424) · [CPU barrier](https://github.com/ggml-org/llama.cpp/blob/b10155/ggml/src/ggml-cpu/ggml-cpu.c#L575-L605)

- **Prompt processing.** A separate loopback test disconnected 200 ms into an uncached 482-token prompt to isolate cancellation during prefill. At eight threads the original policy processed all 482 tokens in all six trials. Release after the cancel log took 1,290–2,661 ms. With a logical batch of 16, all six released mid-prompt (80–192 tokens), 5–153 ms after the cancel log. This diagnostic used a shorter disconnect interval than the app replay.
- **Short-cue decoding.** Limiting only the batch gave 7/8 recoveries in the first default-scheduling app replay. In the failing pair, the old task released 223 ms after cancellation. The short task began 4 ms later, then spent 1,963 ms on three prompt tokens and 3,540 ms on four generated tokens. The short task itself took 5,503 ms. The single-worker candidate used one inference worker and logical batches of 16. This applied to prompt processing and generation on explicit CPU selection and GPU fallback.

## Ordinary subtitle latency

One worker costs throughput when the CPU has capacity for parallel decoding. After repository verification ended, a separate baseline / candidate / candidate / baseline loopback test sent the same three ordinary chat requests to a freshly warmed server in each run. All 12 returned English text within 4.6 seconds.

| Source characters | Output tokens | Original 8 workers, two runs (ms) | Candidate 1 worker, two runs (ms) |
| ---: | ---: | ---: | ---: |
| 18 | 10 | 266, 235 | 938, 969 |
| 35 | 30 | 687, 656 | 2,500, 2,297 |
| 45 | 39 | 813, 937 | 3,187, 2,890 |

These timings cover three synthetic lines on this host. Longer generations can still exhaust the 4.6-second budget.

## Reproduce

Build Core in release mode and set `MEOWCAL_CORE_EXECUTABLE` to that executable. Point `MEOWCAL_CPU_TEST_STORE` at a separate, installed development Core storage root containing the model and runtime. From the repository root:

```powershell
$env:TAURI_CONFIG = Get-Content -Raw src-tauri/tauri.dev.conf.json
cargo test --release --locked --manifest-path src-tauri/Cargo.toml --features core-source-candidate --lib llm::manager::tests::managed_cpu_tests::native_cpu_timeout_recovery -- --exact --ignored --nocapture
```

The test requires eight observed timeouts within 24 pairs and reports an insufficient sample if the long inputs finish sooner. These results cover the measured ARM64 CPU runtime. Normal packages adopt the change through a reviewed Core release and an updated consumer lock.
