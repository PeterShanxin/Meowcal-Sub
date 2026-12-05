# Subtitle resource audit on Windows ARM64 and x64

The translation server dominated the working session on the Snapdragon laptop. The first baseline used 2,297 MiB of mean application-tree private commit during ordinary dialogue. About 1,806 MiB belonged to llama-server. Stopping capture retained the warm model and 2,186 MiB across the app tree. Restarting then took 0.20 seconds. Cold preparation took 7.8–26.0 seconds across the four short runs.

The proposed production change is confined to PP-OCRv6 in shared Core. Consuming the two inference tensors removes a measured 176 KiB–11.86 MiB of output copying per tested frame. This gives both products a smaller OCR data path after their next reviewed Core upgrade. Whole-app memory, battery life and subtitle delivery have separate measurement boundaries.

## Revisions and environment

| Component | Tested configuration |
| --- | --- |
| Sub 1 | Source baseline 768fd8f, product 0.14.0. Windows Tauri debug app with embedded built frontend and an isolated application identifier. Same app executable for both arms, optimized release Core executables. Automatic profile, PP-OCRv6, English to simplified Chinese for playback. |
| Shared Core | Owned by Sub 1 under `core/`. The measured baseline and candidate used API 1, source version 0.2.3. Source at integration base 06bebd4 declares 0.2.4. The reviewed artifact lock on that main is 0.2.3. Candidate integration commit 8926ba5. |
| Sub 2 | Client compatibility suite based on 442fa99. Main e4c324a still pinned Core 0.2.2. Upgrading the source or opening a Core PR does not distribute a new binary. Each app reviews and pins an archive per architecture. |
| ARM64 | HONOR MagicBook Art 14, Snapdragon X Elite X1E80100, 12 logical cores, 31.6 GiB visible RAM, Adreno X1-85 driver 31.0.148.0, Windows 11 build 26300. Balanced power plan. Playback on the 3120 × 2080 internal panel at 200%. |
| Native x64 | ROG NUC, Core Ultra 7 255HX, 31.3 GiB visible RAM, RTX 5060 Laptop GPU driver 32.0.16.2140, Windows build 26300. Headless release inference and OCR. |
| OCR | RapidOCR 3.10.0 conversions of PaddleOCR PP-OCRv6 small ONNX detector and multilingual recognizer, embedded in Core, RTen 0.28 CPU. Windows OCR is a separate backend. |
| Translation | Tencent HY-MT1.5 1.8B Q4_K_M, 1,133,080,512-byte GGUF, SHA-256 in the manifest. llama.cpp b10155 (1cbfd1988), upstream Windows binaries. ARM64 package uses OpenCL Adreno, x64 uses Vulkan. Observed GPU runs offloaded 33/33 layers. CPU runs used zero GPU layers. |

[Engine manifest](../../core/config/engine-manifest.v1.json) · [Core upgrade contract](../CORE_UPGRADE_AUTOMATION.md) · [OCR models and licenses](../../core/models/ppocr/README.md) · [Pinned upstream runtime](https://github.com/ggml-org/llama.cpp/releases/tag/b10155) · [Sub 2 Core integration](https://github.com/PeterShanxin/Meowcal-Sub-2/blob/e4c324a/docs/MEOWCAL_CORE.md)

The ARM64 b10155 binary identified its compiler as Clang 20.1.8. Runtime logs on this laptop show a 1,075.85 MiB OpenCL model buffer, 193.57 MiB CPU-mapped model buffer, 128.00 MiB CPU KV, and 50.00 MiB OpenCL compute buffer at the default setup. The eight measured short prompts reused 13 prefix tokens each after warm-up. Flash attention and mmap followed the packaged runtime defaults. The complete upstream CMake flag set was not reconstructed. The embedded manifest pins the reviewed binaries and hashes. A release upgrade must requalify both backend packages, drivers, fallback, model license and installer.

A comparison of peak resource use across processes is especially sensitive to load. The early, unpaired packaged-Core OCR calibration reached p50/p95/max 125/638/1,002 ms over 20 calls; a separate source calibration was substantially slower than the subsequent matched replay. These calibration runs establish fixture coverage and are excluded from the production comparison. The ARM64 measured Core SHA-256 values were `c29538ae5ae959a8bc3122097bb2734ca537527ebf93ceba72949035022cd9cc` (reviewed), `6c84b7df4531df5f69f203884a934dc0085aeabef4009bdd14d79cd36f5abe83` (A), and `0e6d5c63794b599dee69c14b7d27c6866217661f00a865d0180e958049bbf093` (B).

## Where the work happens

- Sub 1 captures a selected region, prepares raw BGRA, invokes the OCR Core child, filters subtitle bands, applies the stability and eligibility rules, queues a cue, translates through Core and presents the readable FIFO head. The 25 ms display check serves an ordered queue. The app can show a valid answer after the source has changed. A translation success counter alone cannot score live subtitles. [Sub 1 architecture](../ARCHITECTURE.md)
- The usual PP-OCR route performs a single raw recognition pass. Windows OCR and language-specific/compatibility preprocessing have separate paths. Core IPC uses a bounded JSON header plus binary pixel data. There is no per-frame PNG round trip on this path. Detector and recognizer results were copied again inside Core. [OCR implementation](../../core/src/ocr/ppocr/mod.rs)
- Translation uses a managed local server, one slot, a 2,048-token window, memory-mapped model weights and a stable prompt prefix. ARM64 Automatic reserves CPU capacity, requests GPU layers on qualifying Adreno configurations and keeps KV on CPU. It checks physical and commit headroom; x64 qualifies a dedicated Vulkan adapter. CPU fallback remains important. On the measured ARM64 source, CPU batch size is 16, the primary uses eight threads on this machine, and its recovery worker uses one. The CPU launch sweeps below isolated server switches with eight threads and upstream batch defaults. [Launch policy](../../core/src/engine_launch.rs)
- OCR work and model preparation have different lifetimes. Confirming a new area can prewarm the engine. Stop invalidates the translation generation and stops frame processing. OCR process residency varied at the five-second sample. A1 released its OCR child; the reviewed full run retained a second Core child at roughly 41 MiB. The warm llama process survives Stop. Exit ended the observed process tree. WebView2 contributes materially before inference loads. Sub 2 owns BGE search, matching and timeline decisions independently. Shared model artifacts and OS-backed file pages, separate application children and a permanent cross-app service have distinct resource and ownership costs.

## Windows playback baseline

Generated 1280 × 720 MP4s with burned-in, authored subtitles using the repository fixture generator. The video player ran first by itself. The real app then opened in a fresh test profile. The sequence covered idle, cold engine readiness, six seconds of blank input, 24 seconds of four-second cues, 30 seconds of one-second rapid cues, Stop, a five-second wait, a warm restart and Exit. Four fresh processes ran in A/B/B/A order. The same app and selected internal-screen region were used. A is the unchanged Core and B changes its two output-buffer ownership calls.

| Mean app-tree private commit (MiB) | A1 | B1 | B2 | A2 |
| --- | ---: | ---: | ---: | ---: |
| App open, before starting the model | 302 | 316 | 323 | 323 |
| Started, blank screen | 2,476 | 2,427 | 2,460 | 2,466 |
| Four-second dialogue | 2,297 | 2,289 | 2,274 | 2,283 |
| One-second dialogue | 2,266 | 2,252 | excluded | 2,256 |
| Five seconds after Stop | 2,186 | 2,171 | 2,217 | 2,184 |
| Cold preparation (s) | 26.03 | 10.41 | 8.57 | 7.79 |
| Warm restart (s) | 0.20 | 0.23 | 0.11 | 0.25 |

Player-only samples, including PowerShell/WPF and decoding, used median private commit of 539–724 MiB per run and 0.22–0.26 CPU cores. This separate tree is excluded above. In A1, the ordinary-dialogue tree included approximately 1,806 MiB llama-server, 322 MiB WebView2 and 56 MiB combined Core processes. During Stop, OCR gate activity fell to zero and app CPU used 0.02–0.04 cores. The llama process still accounted for roughly 1,530 MiB of WDDM shared GPU memory. Private commit, process working sets and WDDM memory describe overlapping or different resources and must be reported separately. No dedicated-VRAM saving was established.

| Short playback | A1 | B1 | B2 | A2 |
| --- | ---: | ---: | ---: | ---: |
| Four-second cues, translated overlay changes | 6 | 4 | 6 | 6 |
| Source-matched visible before replacement, out of 6 | 4 | 3 | 6 | 6 |
| Rapid translated overlay changes during 30 s | 21 | 13 | excluded | 19 |
| Rapid source-matched visible before replacement | 0 | 0 | excluded | 0 |
| Rapid accepted path p50 / p95 / max (ms) | 1,314 / 1,564 / 1,704 | 1,677 / 5,439 / 5,439 | excluded | 1,397 / 2,024 / 2,024 |

Matched display means the displayed translation was linked to its source event and its normalized OCR source matched the authored cue still playing. Case, spacing and punctuation were normalized. The player's media clock was sampled every 200 ms with interpolation up to 550 ms. This metric measures source identity and timeliness. Semantic quality needs a separate judgment of the target text. Reading-time FIFO may deliberately show an older translation. In A1 one rapid translated event had source text outside the rapid fixture; both transition carryover and OCR misreads can contribute to this count. Short occasional nonsense OCR was observed. No causal whole-app latency or quality advantage is supported by these short comparisons. The B2 player stopped decoding at a fixture switch. Its rapid interval is excluded from workload comparisons. A failed extended attempt with the same harness error was also discarded. The driver now retries a transient file-sharing violation and checks that both videos actually advance.

Process counters were sampled roughly once per second, GPU process memory and engine counters roughly every four seconds. CPU cores are differences in user plus kernel seconds divided by wall seconds for processes present in consecutive samples. The baseline steady interval used 0.67 cores and rapid used 1.26 cores in A1. Cold-start peak, compositor frame drops, board power, energy in Wh and a multi-hour leak rate need separate instrumentation. Per-process working sets were never summed as physical RAM.

## Full playback and micro-batch follow-up

After fixing the test player, both release Core arms completed the full 120-second, 30-cue fixture, then 30 seconds of rapid dialogue. The player clock reached at least 119.5 s and 29.5 s respectively. A third run added only a 64-token GPU micro-batch to the OCR candidate's runtime policy. The driver verified this argument on the owned llama child. A moving, subtitle-free version of the authored background was used for its initial six-second interval. A fourth run used the reviewed 0.2.3 Core archive binary with the same isolated Sub 1 app.

| Full authored playback | Source A | OCR candidate B | B + GPU micro-batch 64 |
| --- | ---: | ---: | ---: |
| Mean app private commit, normal / fast (MiB) | 2,261 / 2,267 | 2,257 / 2,261 | 2,196 / 2,197 |
| Model shared GPU memory during ordinary dialogue (MiB) | 1,529.5 | 1,529.5 | 1,485.7 |
| Mean CPU cores across the app tree, normal / fast | 1.28 / 1.25 | 1.35 / 0.92 | 1.32 / 1.28 |
| Normal translations shown / matched before replacement (of 30) | 30 / 29 | 30 / 30 | 29 / 29 |
| Normal onset to visible, p50 / p95 / max ms, matched in time only | 1,926 / 2,825 / 3,136 | 1,803 / 2,453 / 3,196 | 1,801 / 2,630 / 3,833 |
| Rapid translations shown / matched before replacement (of 30) | 23 / 0 | 23 / 4 | 24 / 0 |

The candidate and baseline both rendered the distinctions between rooms 12 and 13 and between positive and negative statements among the rapid results. Both also translated a corrupt OCR source on one cut. An imperative to move was rendered as encouragement on both arms. On the normal fixture the outputs preserved the main instructions, place, time and negation. These reviews cover authored English-to-Chinese dialogue. The steady fixture repeats eight phrases; the 30 occurrences are timing trials. The isolated eight-cue Chinese-to-English translation probe rendered the older-brother relationship simply as “brother”. Short prompts and accepted output shape have limited power to detect quality changes.

The micro-batch saving survived full-app playback (about 61 MiB private commit and 44 MiB shared GPU allocation relative to B). It also lost one timely normal cue. The rapid on-time count varied from zero to four across these runs. Keep it experimental pending a matched series under pressure with long context. Neither the observed CPU deltas nor WDDM samples establish a battery saving. The GPU counters reported llama activity under the WDDM 3D engine, with 7 of 27 samples showing activity in B's normal dialogue. Sampling every four seconds can miss short dispatches.

See the [per-phase measurements](2026-12-05-suite-resource-playback.csv) for mean and peak app private commit, CPU time per second, observed gate activity and player-clock timing. Origin-to-visible percentiles include only on-time matched cues. This censoring makes the count alongside each latency essential. The full runs ended normally with zero surviving monitored descendants. They cover minutes of playback. An overnight memory slope remains unmeasured.

### Baseline with the reviewed Core

With the reviewed ARM64 Core binary the app averaged **310 MiB open, 2,257 MiB during dialogue, and 2,223 MiB after Stop**. The server itself averaged 1,802 MiB during dialogue. Cold preparation took 9.73 s and warm restart 0.23 s. The six-second moving background produced zero translated events at 3.49 gate observations per second. The experimental micro-batch run also produced zero during its moving-background control. The media clock confirmed motion in both. These short tests do not estimate the false-positive rate on arbitrary films.

![Mean app-tree private commit by process group across five phases, with llama-server dominant after translation starts](2026-12-05-suite-resource-memory.png)

The reviewed baseline showed 29/30 normal cues while their source was visible, with onset-to-overlay p50/p95/max of 1,882/2,948/3,011 ms. In rapid dialogue it displayed 23 translated updates, with zero source matches before replacement. The full run's sampled peak was 2,340 MiB during ordinary dialogue and 2,287 MiB during rapid dialogue. Mean app CPU used 1.25 and 1.13 cores respectively. This is a reviewed Core in an instrumented source app, with authored media on one ARM laptop. Real player frame-presentation intervals and whole-laptop power draw remain unmeasured.

## Shared Core output-copy experiment

RTen's owned `into_data()` can transfer a contiguous tensor's existing Vec and preserves logical order for other layouts. A separate instrumented release build compared the output slice address immediately before and after consumption, and recorded the byte length. It was excluded from timing. Every measured detector and recognizer buffer retained its address. The baseline's `to_vec()` allocated and copied each such output. ONNX weights, inputs, decoding thresholds, line ordering and result structure were identical.

| Authored input | Detector bytes | Recognizer bytes | Total former copy |
| --- | ---: | ---: | ---: |
| Blank | 180,224 | 0 | 176 KiB |
| English | 180,224 | 5,388,480 | 5.31 MiB |
| Chinese | 180,224 | 3,816,840 | 3.81 MiB |
| Faded English | 180,224 | 5,762,680 | 5.67 MiB |
| Two enlarged lines | 1,658,880 | 10,776,960 | 11.86 MiB |

One warm round of all five cases per process, then 12 rounds on ARM64 or eight on x64; two Core workers per process, one request at a time. Timing spans the full Core stdio call. The digest covers the complete response, including text, geometry and raw confidence. All five response digests matched across all four processes on each architecture. Blank remained empty.

| Release Core timing | A1 | B1 | B2 | A2 |
| --- | ---: | ---: | ---: | ---: |
| ARM64 p50 / p95 ms, 60 calls/run | 55.8 / 231.0 | 54.8 / 226.7 | 52.8 / 235.3 | 60.4 / 256.3 |
| ARM64 CPU seconds/run | 8.34 | 8.53 | 8.53 | 9.42 |
| ARM64 peak private commit MiB | 106.8 | 106.7 | 107.2 | 106.7 |
| x64 p50 / p95 / max ms, 40 calls/run | 60.18 / 256.56 / 260.90 | 59.33 / 267.26 / 299.45 | 57.40 / 256.69 / 306.55 | 58.25 / 245.64 / 284.07 |
| x64 CPU seconds/run | 6.27 | 6.23 | 6.09 | 6.16 |
| x64 peak working set MiB | 142.4 | 142.4 | 141.6 | 141.6 |

ARM64 pooled A and B p50/p95/max were **56.92/249.48/277.23 ms** and **54.33/226.73/243.61 ms** (120 calls per arm). The x64 tail moved in the other direction. Adopt the eliminated allocations and byte copies on their direct evidence. Treat timing and peak memory deltas as descriptive on these small mixed-fixture runs.

## Inference configuration experiments

Each isolated b10155 process handled an authored Chinese warm-up followed by eight short Chinese-to-English requests with a stable prompt, temperature zero, fixed seed, single slot and a 120-token output cap. The launcher verified the model hash. These wall times include HTTP inference and exclude OCR, display, retry and app deadlines. p95 equals maximum for eight requests (nearest-rank). The full app baseline above uses its production scheduler.

| One-variable test | Observed cost or gain | Decision |
| --- | --- | --- |
| ARM64 CPU, disable weight repacking | 1,580.5 → 696.7 MiB end private commit. Median 405 → 807 ms, p95/max 770 → 1,096 ms. CPU 14.13 → 21.62 s for eight cues. A second no-repack block reached 1,077 ms median. The reverse default CPU run timed out after one measured cue. | **Conditional** on severe memory pressure. A substantial memory trade with greater active CPU cost. Keep the measured recovery-only policy. |
| ARM64 GPU, micro-batch cap 64 | 1,812.7 → 1,759.7–1,760.2 MiB end private, peak working set 3,021–3,022 → 2,846–2,849 MiB. A medians 1,031/1,103 ms and B 1,045/1,201 ms. Same eight translations. | **Investigate further** under full app load with long contexts, cold-start and memory pressure. |
| ARM64 GPU, context 2,048 → 1,024 | About 64 MiB less end private. Median 977–1,104 ms. Same outputs on short empty-history prompts. | **Defer**. Long-context quality and available context budget are consequential. |
| ARM64 GPU, skip warmup | Readiness 10.54/9.90 s with warmup and 21.92/15.14 s without. Peak working set fell about 130 MiB. First reply slowed from about 0.54 s to 0.66–0.70 s. | **Reject as a general default**. Shared desktop load makes cold timings noisy. |
| ARM64 CPU, disable polling | One completed block had 678 ms median, 994 ms p95/max and 16.8 CPU seconds. An earlier attempt timed out. | **Defer**. No repeatable improvement. |
| x64 Vulkan vs CPU | RTX median 97/95 ms, max 119/119 ms and 1,483/1,484 MiB end private. CPU 313/308 ms, max 383/409 ms and 400/399 MiB. Both GPU blocks offloaded all 33 layers. | **Retain** existing dedicated GPU qualification and CPU fallback. Different memory/latency balance from the laptop. |

All ARM64 GPU micro-batch/context blocks returned identical output across policies on these eight cues, including negation, numbers and named weekdays. The short-cue sample cannot establish long-context quality. The default CPU and GPU lanes used different scheduling and have separate CPU/GPU resource costs. A reported 8 GiB server prompt-cache capacity is a ceiling. The process counters and per-request prefix hits show why treating that ceiling as committed memory would misidentify the main bottleneck.

## Remaining directions in ROI order

| Recommendation | Measured evidence or open question | Products and change cost |
| --- | --- | --- |
| **Adopt** ownership transfer at PP-OCR output | Saves one or two real allocations per fixture, with identical complete results on both native architectures. | Shared Core, two lines, no new dependency or model. Per-product binary upgrade required. |
| **Investigate further** explicit Stop under memory pressure | Retaining roughly 1.8 GiB of model private commit buys a ~0.1–0.25 s restart. Cold preparation can take seconds to tens of seconds. Measure stop duration, pressure events and user return before choosing eviction or grace periods. | Shared engine lifecycle with app-owned session intent. Medium complexity. Do not unload on subtitle gaps. |
| **Investigate further** rapid-cue timeliness | Source-matched overlay arrival misses one-second cuts in the measured schedule, including correct late translations. Compare an agreed display objective and matched player clocks under load, with queue age, rejected OCR and visible duration. | Primarily Sub 1 session and reading policy. Changes require user-experience evidence. |
| **Investigate further** ARM64 GPU micro-batch | About 53 MiB process-private savings with an uncertain latency trade. | Shared Core policy on qualified ARM64 GPUs only. Small code change with a larger validation matrix. |
| **Conditional** weight repacking, dedicated GPU offload | See paired resource and timing measurements above. | Shared engine. Different defaults by backend and hardware already exist. |
| **Defer** whole-frame equality and broad adaptive polling | In 8,007 sampled frames from 12 subtitle-region sets, only eight of 7,995 adjacent pairs repeated exactly (~0.10%). No solid frames were found. Static pauses and selected smaller image regions have different hit rates. No new admission gate was tested on fading or one-frame cues. | Sub 1 capture policy; preserve short cues, recovery latency and existing stability gates. |
| **Retain** queue deduplication, cancellation and current prompt handling | Stable cue identity, a serialized FIFO, bounded retries, a five-second cue budget and session invalidation already exist. Previous paired CPU experiment delivered 66/120 versus 54/120 correct on time with a duplicate helper, zero helper wins in 18 requests. Default recent-line context is off. Existing prefix reuse produced cache hits on short requests. Cross-cue text-only result reuse could change meaning with context, source language or speaker. | Sub 1 policy and shared engine, low ROI for duplicating existing safeguards. [CPU hedge evidence](2026-12-05-arm64-cpu-hedge.md) |
| **Defer** backend/build/quantization migrations | b10155 works on both machines. KV quantization, other GGUFs, CUDA, DirectML, ONNX Runtime, OpenVINO and Snapdragon NPU lack matched quality, driver and package evidence here. Existing OCR already uses ONNX model files with a CPU runtime. A new engine or smaller download requires separate license and validation work. | Potentially both, high compatibility and distribution cost. |
| **Defer** shared-memory IPC, WebView rewrite and a permanent model service | Existing IPC already sends raw pixels. WebView2 is visible in the ~300 MiB idle budget. No profiled UI hot loop or selected IPC bottleneck justified changing frameworks. Both apps can reuse verified model files. Simultaneous use frequency and actual shareable resident pages were not measured. | Different product lifecycles, version isolation and service ownership make permanent runtime sharing expensive. |

## Reproduction and adoption

Use Python 3.11+ on Windows with Pillow for the OCR driver. Build optimized Core executables from 768fd8f and from the same revision with the two ownership calls changed. Supply distinct output filenames and run A/B/B/A. Pass the reported source version to the API handshake. Run the comparison again using the current release preparation branch before distributing binaries.

~~~powershell
python scripts/benchmark_ppocr_replay.py --core <baseline.exe> --repo . --version 0.2.3 --output A.jsonl --repeats 12
python scripts/benchmark_ppocr_replay.py --core <candidate.exe> --repo . --version 0.2.3 --output B.jsonl --reference A.jsonl --repeats 12
python scripts/benchmark_launch.py --arch arm64 --server <llama-server.exe> --model <reviewed.gguf> --output sweep.jsonl gpu gpu-ub64 gpu-ub64 gpu
~~~

Use the [native playback fixtures](../../evals/native-playback/README.md) for the playback lane. Keep the same scale, actual screen region, model, languages, power plan and process build. Verify that the player's media clock advances in each segment and that the overlay presents text. Separate the player's process tree. Capture-to-gate time includes preprocessing, the full OCR call and band filtering. It differs from both the isolated OCR timings and onset-to-visible latency.

Sub 1 and Sub 2 can take this change through a reviewed shared Core release and their existing architecture-specific locks. The change adds no settings, capabilities, model downloads or schema fields. The pinned-package comparison and the source-candidate compatibility lane are different tests. Reverting the two ownership calls restores the previous data path.

On Sub 2 main e4c324a, 284 tests passed with the ARM64 candidate supplied through the development override. Coverage included a real Core handshake, nonblank/blank PP-OCR, semantic search, anchor evidence, playback observation, synchronization and timeline decisions. On native x64, all 21 release PP-OCR unit tests passed. Neither product artifact pin changed.
