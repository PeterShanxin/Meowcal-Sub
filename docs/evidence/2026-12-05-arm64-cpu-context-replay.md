# ARM64 CPU translation with subtitle history

On the Snapdragon X Elite, this headless release replay measures policy A with the application’s `memoryAndRecent` setting. The app has 4,600 ms for inference and a 5,000 ms pipeline deadline per cue. Policy A uses the multithreaded primary for ordinary subtitles and the single-thread worker for recovery. [Earlier release replay without history](2026-12-04-arm64-adaptive-cpu.md)

Only 6 of the 13 controls produced a faithful translation (1,137–2,225 ms, median 1,966 ms). Four answers reversed the condition, one added an unsupported converse, and two timed out. In the continuous replay all 48 first short cues after a real timeout translated correctly after the app dropped history. In the separate full-history diagnostic, only 3 of 16 first short cues sent with both summary and recent history translated correctly.

## The 35-character subtitle

The control says that **if the train still cannot arrive on time tomorrow morning, the family must take their two children home by road**. The same Chinese control and long/short pairs come from the prior release test. The score checks the condition, obligation, destination and both children. A fluent inverse conditional fails the meaning check. Each row below pools one initial control per fresh Core with the specified history and CPU affinity. Times are measured from submitting the cue to the app result.

| History sent | CPU affinity | Correct / trials | Wrong meaning | No accepted answer | Correct arrivals (ms) |
| --- | --- | ---: | ---: | ---: | --- |
| recent | default | 1/4 | 3 | 0 | 1,997 |
| recent | three | 0/1 | 1 | 0 | — |
| memory+recent | default | 4/5 | 0 | 1 | 1,137, 1,360, 1,934, 2,141 |
| memory+recent | three | 1/3 | 1 | 1 | 2,225 |

In the four archived release controls with empty history, the answers preserved both the late-train condition and the need to travel home with the children (804–2,328 ms). Those earlier runs had different host load. The two sets do not give a paired estimate of context overhead.

## First short immediately after a timeout

Each of the 104 qualifying long requests had a native slot start followed by a local-engine timeout after 4,600–4,627 ms on one of the two original long subtitles. The next request in the same Core was “谢谢你。”, “早上好。” or “明天见。” with no sleep, retry by the harness, or restart before it. The app translated the short cue under its own five-second cap. Scoring checks the complete English response and the real backend. The table groups outcomes by the history actually sent in the translation request.

| Replay | History sent on first short | Correct / genuine timeouts | Correct median (ms) | Correct range (ms) |
| --- | --- | ---: | ---: | ---: |
| continuous | plain | 48/48 | 700 | 457–2,141 |
| scene | memory | 14/16 | 2767 | 497–4,333 |
| scene | memory/plain | 8/8 | 981 | 700–4,306 |
| scene | plain | 8/8 | 772 | 590–1,556 |
| held | memory+recent | 3/16 | 4517 | 4,057–4,553 |
| held | recent | 0/8 | — | — |

- **Continuous** keeps the original application translation manager, its context tier and rolling OCR history for the entire release replay.
- **Scene** starts each long/short pair with the same three history lines and the configured initial tier. The manager and its normal degradation policy carry through from the long cue into the short cue.
- **Held**, when present, isolates the cost of sending the full history after a real timeout. Two app managers share one Core. Both are prepared before the long request. The short manager also records the long source, as the capture loop would. Its full tier survives because it did not run the timed-out request. The adaptive Core, model, translation checks and deadlines are identical. This measures the cost of a populated request independently of the automatic tier change in a continuous session.

## Reproduction and scope

The original development session recorded cue lengths, not the captured text or its history. The 35-character cue was the first one enqueued in that capture session. Its historical prompt cannot be reconstructed. The replay uses the owner-reported CPU and context settings on an isolated copy of the development configuration: three recent lines, 15% context budget, 600 context characters, 12 history entries and a 6,000 ms scene gap. It runs the same release app test entry point as the previous 35-character replay, using the b10155 CPU runtime and HY-MT1.5-1.8B-Q4_K_M on Windows ARM64 build 26300. The test calls the app’s snapshot, record, prompt router, translation manager, managed Core and output checks. Rendering, capture and concurrent summary scheduling are outside the measured interval.

For the recent-history case the application recorded the first three lines of the [station fixture](2026-12-05-arm64-cpu-hedge-paired.csv): the tickets for North Station, the platform change and “不用等我，我自己走回去。” For the mature-memory case, the installed model first summarized six other lines from that same segment through the app’s managed summarizer. The application stored the resulting nonempty summary and the three recent lines before the timed cue. Each subsequent cue took a fresh context snapshot before recording its own source. Diagnostics at the app-to-Core request boundary recorded the prompt actually sent, including any tier change or retry. A memory-only request contains the generated summary with zero recent lines. A memory/plain row indicates that the app retried without the summary before returning the translation. A plain request has neither.

The planner can reduce the tier after a timeout or a context-bearing success over 1,800 ms. The lower tier persists across cues in the same manager. A memory-only tier with no summary also produces a plain request. The first short can therefore recover under the original settings while sending less context than the long subtitle. [Tier selection](../../src-tauri/src/llm/translation_planner.rs) · [Context snapshot](../../src-tauri/src/llm/manager.rs)

The [per-cue results](2026-12-05-arm64-cpu-context-replay.csv) include the English outputs, meaning review, configured run, actual prompt history, timings, warnings and long requests that completed without a timeout. Slashes preserve multiple attempts in order. The 13 measured runs each shut down normally and passed the owned-process sweep. The findings cover these authored subtitles and this laptop.
