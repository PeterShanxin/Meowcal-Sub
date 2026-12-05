# Automatic subtitle translation on Snapdragon X Elite

## Integration decision

Shared Core can run the established HY-MT service on Hexagon. The product sends the same chat messages, sampling settings and completion deadlines through the existing Core API. One owned server opens the existing HY-MT1.5-1.8B Q4_K_M GGUF. The OpenCL/CPU package stays independently usable.

| Integration | What was verified | Product cost |
| --- | --- | --- |
| Existing llama-server interface with a signed HTP backend | A real product prompt produced “Let’s not talk about the clock tower for now.” Verbose diagnostics identified HTP0 in cDSP domain 3, signed v73, 33/33 layers, 1,179 MiB of device model tensors and 128 MiB of device KV. Only the 13 reviewed files were present. | Reuses the chat template, sampler, diagnostics, process lifetime, health and recovery. Maintainers qualify two archive pins together. |
| GenieX Serve 0.12.1 | The official CLI served the same GGUF and recovered after restart in the earlier trial. Its supported local import duplicated the 1.13 GB model. The Windows installer registers an application and changes the user's PATH. | A second model registry and independent installation/update lifecycle. |
| Isolated GenieX SDK worker | Actual HTP generation, including 384 sustained requests, in the earlier trial. That probe consumed pretokenized input. | A shipped worker would own chat templating, sampling parity, stop reasons, context reset, cancellation and the IPC contract or an HTTP adapter. |
| Direct libllama, including running it in Core | The same-release direct worker showed no CPU latency or private-memory advantage. The loopback and tokenization probe took about 2–15 ms at the median. | In-process inference exposes the Core owner to native driver faults. A separate FFI worker keeps isolation but makes Meowcal responsible for the decoder integration across all hardware. |

The server and its high-level libraries come from b12948. The SDK supplies the complete ggml registry, host backends and signed DSP. The SDK's llama.cpp revision is one commit ahead; all changed files concern chat/Jinja and their tests. The ggml and model execution sources are identical. High-level libraries stay together with their original server. There is no cross-release ABI promise. A future pair needs a fresh import inventory, a device-placement trace, and the product acceptance run. A previous attempt that replaced the high-level libraries as well failed Windows entry-point resolution. [Source comparison](https://github.com/ggml-org/llama.cpp/compare/b12948...ee4671584cbb7da8a281e7ee846c61083fb63f58) · [Earlier measurements and failed alternatives](2026-12-05-inference-runtime-architecture.md)

## Installation, licensing and fallback

- The eligible device currently reports a started ComputeAccelerator under ACPI QCOM0D0A, description containing X1E80100 and driver 30.0.215.0. Windows presents the SOC name through DeviceDesc on the tested Honor. The SDK's signed package needs no test signing, certificate import, administrator setup or separate QAIRT install. Other generations and drivers need their own qualification. [Vendor Windows instructions](https://github.com/qualcomm/GenieX/blob/v0.12.1/notes/run.md)
- Explicit Install/Repair first establishes the normal fallback. On eligible hardware it downloads two fixed, publisher-hosted archives, 13,531,389 and 99,056,851 bytes. Core verifies each complete SHA-256 before extracting allowlisted members. The optional executables, libraries and catalog total 31,756,192 bytes before notices. Temporary archives disappear after staging. CPU-only and unqualified hosts skip this component. If the optional download fails, the base installation remains usable. [Reviewed package inventory](../../core/config/snapdragon-htp.v1.json)
- Installation and startup retain the existing partition and lease discipline. Another version or the other consumer can adopt matching files locally from a same-profile/same-architecture partition. On an existing offline installation with no matching package, Automatic continues on the verified legacy engine. Install/Repair is the online acquisition path. A previously installed fallback and the GGUF remain available throughout.
- Meowcal distributes its own adapter and attribution. Clients acquire original archives from ggml-org and Qualcomm. The local installed subset contains ggml/llama.cpp libraries, the signed kernel/catalog files, and bundled notices. QAIRT and the vendor-supplied OpenMP DLL are excluded. Core verifies exact file contents and rejects unexpected neighbors before executing the optional worker. The software licenses and catalog signature answer separate questions. Publishing a repacked binary mirror would need its own redistribution assessment. Tencent's original model terms continue to apply. [Qualcomm license](https://github.com/qualcomm/GenieX/blob/v0.12.1/LICENSE) · [Third-party notices](https://github.com/qualcomm/GenieX/blob/v0.12.1/NOTICE) · [llama.cpp license](https://github.com/ggml-org/llama.cpp/blob/b12948/LICENSE) · [Kernel signing provenance](https://github.com/qualcomm/GenieX/blob/v0.12.1/notes/release.md) · [Tencent terms](https://huggingface.co/tencent/HY-MT1.5-1.8B/blob/main/License.txt)
- Startup checks current physical and commit headroom, binds loopback and qualifies the actual model with a known translation under an 18-second maximum within the shared startup budget. A failed start, vanished worker, confirmed bad inference or successive cue timeouts retires the owned NPU process. A 15-minute marker for the pinned component lets replacement Core processes select GPU or CPU. Explicit successful repair clears it. Compatibility selects CPU directly. Closing Core uses the same Windows job lifetime as the legacy engine.
- Both release channels use the same explicit asset pipeline and operate offline once provisioned. The GitHub installer can supply the app-local CRT. The Store variant uses its VCLibs framework. Store policy 10.2.2 governs dynamically obtained code and the app's described function. New Core artifacts require the normal independent release and reviewed consumer pin updates. A hardware acceptance result does not certify a Store submission. [Store policies](https://learn.microsoft.com/en-us/windows/apps/publish/store-policies) · [Core release boundaries](../adr/0004-versioned-meowcal-core.md)

## Native Automatic acceptance

On 2026-12-05 the Honor MagicBook Art 14 ran Windows ARM64 build 26300 with 31.6 GiB RAM, X1E80100, Adreno X1-85 driver 31.0.148.0 and Hexagon driver 30.0.215.0. The same optimized Tauri app, embedded frontend, internal monitor, authored video and HY-MT GGUF were used in A/B/B/A order. A was the optimized main baseline `c74f77f` with b10155 OpenCL. B used the source candidate implemented in `7e28e15`. A development application identity and separate cache protected the installed release. No forced device setting was passed. The actual child command identified HTP0 or Adreno. The capture region, PP-OCR, translation pipeline, and rendered native overlay all ran. The driver observed visible text in the actual overlay WebView and aligned it with the player's position and authored source. The ordinary clip has 30 four-second cues. The rapid clip has 30 one-second cues.

| Metric | A1 Adreno | B1 HTP | B2 HTP | A2 Adreno |
| --- | ---: | ---: | ---: | ---: |
| Ordinary visible during its cue | 30/30 | 30/30 | 30/30 | 30/30 |
| Ordinary onset to visible P50 / P95, ms | 1,364 / 1,882 | 973 / 1,222 | 1,035 / 1,284 | 1,579 / 2,255 |
| Ordinary model P50 / P95, ms | 621 / 1,177 | 235 / 445 | 235 / 439 | 713 / 1,276 |
| Rapid visible during its cue | 0/30 | 15/30 | 21/30 | 13/30 |
| Rapid model P50 / P95, ms | 518 / 742 | 174 / 252 | 169 / 216 | 397 / 544 |
| Ordinary app-tree private commit, mean MiB | 2,274 | 619 | 620 | 2,277 |
| Ordinary server working set, median MiB | 2,847 | 1,678 | 1,678 | 2,842 |
| Ordinary app-tree CPU, mean busy cores | 1.10 | 0.90 | 0.89 | 1.02 |
| Start to engine ready, seconds | 23.48 | 3.58 | 3.65 | 8.00 |
| Stop / start command acknowledgement, seconds | 0.37 / 0.05 | 0.36 / 0.05 | 0.34 / 0.05 | 0.36 / 0.04 |

Both HTP runs displayed new translated cues during the nine-second restart window. Neither Adreno run displayed a new translation before that window closed. All four app processes exited successfully, with zero surviving descendants needing termination. Video advanced through 119.7–119.9 seconds during the normal clip and 29.5–29.7 during the rapid clip. The player clock cannot quantify compositor frame drops. Fresh process starts reused the OS file cache. Visible latency includes only cues shown in time. Misses remain in the separate 30-cue denominators. The native comparison includes Sub 1's existing OCR scheduling: verified GPU translation allows four OCR workers and the other states use two. Both the server revision and accelerator differ. Per-process private commit and working set exclude some driver/device allocations. [Per-run measurements](../../evals/runtime-architecture/automatic-native.json)

Windows EMI rail counters were sampled for the reversed pair on AC. Ordinary whole-system power averaged **22.11 W on Adreno and 22.20 W on HTP**. Rapid dialogue averaged **25.86 and 22.96 W**, respectively. The GPU rail went from 0.376 to 0.062 W during ordinary playback and from 0.734 to 0.041 W during rapid playback. The host exposed no independent NPU rail. Each power comparison covers one interval per backend, with other desktop loads present. These results support freeing the GPU and a lower system draw under rapid dialogue on this host. Battery endurance requires separate observation.

### Worker loss, stop and recovery

During an additional release-app playback run, the controller terminated only the app-owned HTP worker while its translated subtitles were visible. The same session launched the b10155 Adreno worker 3.34 seconds later and displayed the first replacement translation 16.62 seconds after the termination. Subsequent subtitles continued, and Stop, Start and Quit completed. A new Core process during cooldown translated on GPU. Explicit Repair and a new readiness check restored HTP. A separate Compatibility request selected CPU. A one-millisecond cue deadline returned a timeout, a normal completion then succeeded on HTP, and two successive one-millisecond deadlines caused the next readiness to select GPU. Placing an unexpected inert file beside the optional DLLs also selected the healthy GPU fallback. These tests used only private task-owned assets.

**Before the worker was stopped**

![Real subtitle from the HTP worker](snapdragon-automatic/npu-subtitle.png)

**First visible translation after Adreno recovered**

![Real subtitle from the Adreno fallback](snapdragon-automatic/fallback-gpu-subtitle.png)

### Consumer compatibility and translation review

Four passes of eight authored cues through the actual Python API 1 client used the same model, prompts, context, greedy settings and token limits. All 64 completions stopped normally. Paired latency P50/P95 was **724/1,733 ms on GPU and 314/753 ms on HTP**. The outputs were byte-identical in 27/32 pairs. The train paraphrases preserved the departure time. The long cue exposed a real difference: HTP rendered 再 as “again” in a sequential instruction where “then” fits better. Both backends chose “bus” for the ambiguous 车. The context case retained a pronoun on both. Eight cues cannot establish general translation-quality equivalence. [Prompts](../../evals/runtime-architecture/cases.json) · [Exact responses and binary digests](../../evals/runtime-architecture/automatic-consumers.json)

Sub 2 at `e4c324a` used its real Core client with client ID `sub2`, translated eight cues on HTP, and kept its independent BGE-small-zh model serving the semantic index concurrently. The authored train paraphrase matched the expected second subtitle at cosine score 0.8620. NTFS file IDs matched across both Core partitions for the GGUF and optional server following offline adoption. The PP-OCR, Core client, semantic, source/target track and playback regressions passed (186 tests), including a real rendered caption and blank-frame OCR check.

On the physical x64 ROG NUC, a native release build of the same Core completed explicit Install and a real translation on Vulkan. Compatibility produced the same English sample on CPU. The isolated partition contained no Hexagon payload and the install emitted no optional download events. The Windows and ARM64 GPU paths remain qualified independently.

## Delivery and rollback

The development binaries used API 1 and the source version 0.2.4. The published [core-v0.2.4](https://github.com/PeterShanxin/Meowcal-Sub/releases/tag/core-v0.2.4) predates this implementation. Reproduction requires the candidate commit. Distribution requires a new Core version. At qualification Sub 1 pinned 0.2.3 and Sub 2 pinned 0.2.2.

The final embedded notices and their normalized bytes were reverified with a native release Core (SHA-256 `96484fa570ae276674305e8a120ca1e2847a989acabcc489ce41c989b44130ce`). Explicit online Repair and a fresh offline readiness call both selected HTP and translated. With the optional staging path deliberately held unavailable in a separate installation, explicit Install returned success and the base GPU translated. Full Windows ARM64 source-candidate verification passed, including 142 browser tests. Additional qualification and review records are linked from [PR #420](https://github.com/PeterShanxin/Meowcal-Sub/pull/420).

1. Review the source and hardware evidence, then build the normal independently versioned Core packages. Both product pins continue to refer to their previously reviewed releases until their separate upgrade PRs verify the new artifacts.
2. For a consumer pin change, run the signed package and installed app smoke gates on ARM64 and x64. In each channel verify the application description, runtime download stage, packaged CRT, offline readiness and fallback. Existing qualified offline installations with no copy of the optional runtime can acquire it through Install/Repair.
3. Roll back a consumer independently by restoring its preceding reviewed Core pin. On an affected machine Compatibility immediately selects CPU. A future Core can disable the qualification entry while continuing to use the same GGUF and the base engine. Broader device/driver coverage requires hardware-specific evidence.
