# Adaptive ARM64 CPU translation

Core keeps the primary llama.cpp server multithreaded. On the 12-core Snapdragon X Elite it uses eight workers with the normal process affinity and two when restricted to three cores. Both CPU paths use logical batches of 16. b10155 reads the worker count at launch. Its HTTP property handler accepts no thread-count update. [b10155 server source](https://github.com/ggml-org/llama.cpp/blob/b10155/tools/server/server-context.cpp#L4573-L4584)

An ordinary request that completes in the first half of its budget uses only the primary. At the halfway mark (2.3 s for a subtitle), Core can start a separate one-thread server on loopback. It maps the same GGUF without repacking weights or running a model warmup. It receives a completion only after the preceding request actually expires. Its readiness check and inference both fit inside the new cue's original budget. The first regular completion that finishes before the halfway mark retires the extra process. Session shutdown reaps both children.

## Ordinary subtitles

Windows ARM64, Snapdragon X Elite X1E80100, HY-MT1.5-1.8B-Q4_K_M and the installed b10155 CPU runtime. The code under test was committed as `4a6eada`. The same 18-, 35- and 45-character Chinese prompts and deterministic English chat settings from the [single-worker experiment](2026-12-04-arm64-cpu-cancellation.md) ran in the same order. The loopback comparison used freshly warmed servers in single / multi / multi / single order. The last column includes the release Core protocol and scheduling. All 15 translations returned English text.

| Source length | Output tokens | Fixed one thread, ms | Normal eight threads, ms | Through release Core, ms |
| ---: | ---: | ---: | ---: | ---: |
| 18 | 10 | 656 / 860 | 203 / 407 | 297 |
| 35 | 30 | 1,766 / 2,359 | 656 / 1,203 | 1,375 |
| 45 | 39 | 2,297 / 2,938 | 1,063 / 1,156 | 2,172 |

After repository verification and browser tests exited, a second original / adaptive / adaptive / original comparison kept both engines at eight threads. The original used b10155's default logical batch size and the adaptive primary used 16. All five runs used empty history, temperature 0 and a 120-token output cap. Each server was warmed with the same greeting before the three measured requests. The final column includes Core transport.

| Source length | Original eight threads, ms | Adaptive eight threads, ms | Through the final release Core, ms |
| ---: | ---: | ---: | ---: |
| 18 | 282 / 407 | 312 / 297 | 500 |
| 35 | 828 / 1,187 | 1,250 / 766 | 1,953 |
| 45 | 813 / 1,922 | 1,188 / 1,109 | 2,750 |

In the 1,953 ms Core result, llama.cpp recorded 291 ms to evaluate the 21 uncached prompt tokens and 1,656 ms to generate 30 tokens. Its 1,947 ms total accounts for all but about 6 ms of the observed latency.

The three source lines were:

- 请问明天早上第一班火车什么时候到站？
- 如果明天早上的火车还是不能准时到站，我们就得带着两个孩子坐汽车回家了。
- 昨天傍晚我们在车站等了很久，最后还是决定给两位老师打电话，请他们明天早上在学校门口等我们。

## First cue after timeout

The release app replay uses the existing 35-character control, two long inputs and three short answers. It issues the short request immediately after the long one returns, keeps the same Core PID, disables mock fallback and checks the expected English answer inside the five-second outer deadline. Each of the four runs used the rebuilt development-identifier release app test executable and release Core. Repository verification was running concurrently. Only long calls that actually expired count as timeout trials. [Replay and setup](2026-12-04-arm64-cpu-cancellation.md#reproduce)

| Release replay | First short translations | 35-character control (ms) | First short p50 / max (ms) |
| --- | ---: | ---: | ---: |
| Default affinity, first replay | 8/8 | 804 | 930 / 1,730 |
| Default affinity, second replay | 8/8 | 2,328 | 674 / 1,797 |
| Three-core affinity | 8/8 | 1,686 | 654 / 1,348 |
| Default affinity, third replay | 8/8 | 1,498 | 812 / 1,746 |

Across all four runs, 32/32 first short translations succeeded. Their median was 766 ms, nearest-rank p95 was 1,746 ms and the maximum was 1,797 ms. Long-cue timeouts arrived at 4,601–4,616 ms. Each replay used a fresh Core and ended with an empty sweep for test-owned processes. [All counted trials](2026-12-04-arm64-adaptive-cpu.csv)

## Resource and scheduling checks

Waiting until the timeout to launch a fresh recovery process gave only 5/8 immediate short translations. Three launches plus inference exhausted the short cue's own budget. Preparing the auxiliary process while the long request is still running gives it a head start without decoding a subtitle speculatively.

On this host Rust reported 12 available CPUs even inside a three-core process affinity mask. Using eight workers there caused the 35-character control to expire at 4,612 ms. Core now reads the Windows process affinity mask for CPU inference and leaves room for other work.

A separate release Core protocol run compared the producing engine's receipt prefix and inspected Core's own child processes. The ordinary warmup had one eight-thread process. Immediately after a real 4.6-second timeout, the first short input returned “Thank you.” in 1,109 ms with the recovery engine's receipt. Both processes were present. The next 35-character input translated in 1,672 ms with the original producer's receipt. Only the original eight-thread PID remained. Core acknowledged shutdown and the process sweep found no survivors.

During that recovery the single-thread process held 632 MiB of private bytes and a 1,667 MiB working set, which includes shared mapped pages. This is a temporary cost while the worker is prepared or serving recovery. If no further requests arrive, session shutdown also releases it.

These timings cover headless translation and the local engine. A packaged application adopts this candidate through a reviewed Core release and consumer pin.
