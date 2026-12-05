# Automatic translation calibration

The candidate keeps the production HY-MT1.5 1.8B Q4_K_M GGUF and the hash-pinned runtime manifests from [#420](https://github.com/PeterShanxin/Meowcal-Sub/pull/420). The two apps negotiate the optional `automaticProfile` capability with Shared Core. A released Core without that capability keeps its original startup flow. The translation worker remains isolated so it can be restarted after a fault.

## Measurement method

The comparison uses release-mode Core executables from `22d30be` and `e9f09cb`. The model SHA-256 is `4383ac0c3c8e476de98ff979c2a3f069f8c4fb385e7860cf2d28da896cc477c7`. ARM64 uses llama.cpp b10155 with Adreno OpenCL, or b12948 with the GenieX 0.12.1 signed Hexagon v73 files. The x64 control uses the pinned b10155 Vulkan worker.

For a fresh, private storage partition with the verified model and runtime, run the [API benchmark](../../evals/runtime-architecture/check_automatic.py) with `--core EXE --storage-root DIR --version 0.2.4 --action ready --output RESULT.json`. Use `--action calibrate` to force the short comparison. The harness requests three authored Chinese-to-English subtitles four times, with temperature zero, at most 35 output tokens and one request at a time. Translation latency includes the Core protocol round trip, generation and validation. Startup is timed separately. P95 is nearest rank, so it equals the maximum for 12 requests.

Calibration uses two different fixed prompts. Each candidate must complete both and preserve their expected meaning. The selection compares the slower of the two calls. Within 15% of the fastest result it favors lower worker CPU time, then lower private commit. CPU time is aggregated across threads. Private commit omits shared graphics memory. Neither counter measures total device power.

Individual translation timings and trial counters are available in the [aggregate results](../../evals/runtime-architecture/automatic-calibration.json).

## Windows ARM64

The Honor MagicBook Art 14 used a Snapdragon X Elite X1E80100, 31.6 GiB usable RAM, Windows 11 build 26300, Adreno X1-85 and the signed Hexagon v73 image. The tests ran serially with sufficient memory headroom. The same installed NPU files and base model were available to both versions. Two control runs bracketed qualification and the first cached run.

| Release build and state | Readiness or explicit calibration | Subtitle P50 | P95 / maximum | Normal completions |
| --- | ---: | ---: | ---: | ---: |
| #420 control A | 6.338 s | 273 ms | 330 ms | 12/12 |
| Candidate qualification, three workers sequentially | 38.149 s, then 4 ms for warm ready | 273 ms | 320 ms | 12/12 |
| Candidate fresh Core with cache | 5.502 s | 263.5 ms | 312 ms | 12/12 |
| #420 control B | 5.717 s | 278.5 ms | 314 ms | 12/12 |

| Candidate on Honor | Slower qualification cue | Worker private commit | Worker CPU time across two cues |
| --- | ---: | ---: | ---: |
| NPU | 478 ms | 146 MiB | 453 ms |
| CPU | 912 ms | 1,519 MiB | 5,187 ms |
| Adreno GPU | 1,241 ms | 1,810 MiB | 391 ms |

All three lanes passed both output checks. Automatic selected NPU. The 12 outputs from both #420 controls, the qualification run and the cached run matched exactly. The cached run did not rewrite the measurements. This experiment measures steady single-user translation and one-time device selection. It gives no evidence of a material per-cue improvement on a previously provisioned Honor that already selected NPU. Users who skip acceleration bypass the comparison for that Start.

### Cache invalidation and offline operation

A changed fingerprint in the private result file stood in for a previous driver. The next ordinary Start ran qualification again, chose NPU, and completed 12/12 (283.5 ms P50, 321 ms P95). The following fresh Core reused that result without rewriting it (281 ms P50, 345 ms P95). No host driver was changed.

In a second base-only partition, a process-local unreachable proxy blocked the optional download while loopback inference stayed available. The download returned `ENGINE_DOWNLOAD_REQUEST` after 11.75 seconds. The same Core then started the existing GPU, translated successfully and returned a normal stop. Repeating the offer claim returned false.

## Windows x64

A ROG NUC15JNKU7X4 (Core Ultra 7 255HX, 32 GB, Windows 11 build 26300) had both Intel UHD and an RTX 5060 Laptop GPU. The NVIDIA driver was 32.0.16.2140. Core tried the CPU and the runtime's Vulkan0 adapter. The GPU probe took 96 ms for its slower cue, versus 347 ms on CPU. Across the two probes the worker used 63 ms and 9,469 ms of CPU time respectively. Worker private commit was 1,471 MiB on GPU and 391 MiB on CPU. The optional component was ineligible, with no prompt and zero download bytes.

| Build and state | Ready from a fresh Core | Calibration | Subtitle P50 | P95 / maximum | Normal completions |
| --- | ---: | ---: | ---: | ---: | ---: |
| #420, existing Automatic | 2,992 ms | — | 59.5 ms | 84 ms | 12/12 |
| Candidate, explicit calibration | 2 ms with the selected worker warm | 5,806 ms | 56.5 ms | 65 ms | 12/12 |
| Candidate, fresh Core using cache | 2,895 ms | — | 58 ms | 66 ms | 12/12 |

All 12 translations matched the #420 output exactly in both candidate runs. Both versions ran the same GPU worker. These short runs establish the cost of selection and cache reuse on this machine. Differences of a few milliseconds are too small to establish a faster translator. The old and candidate Core binaries had SHA-256 `07d932482da8e92e5243fc9f8ef0899221c966c053618b15edb5039879e89093` and `1ed24f26c821da95cec765b1a51e53258c3af5bf3f0a0447bf5b7cbf030d57bc`. The runtime enumerated the RTX as Vulkan0 and Intel graphics as Vulkan1. With this GPU result still cached, a fresh Compatibility session selected CPU, completed 12/12 translations, and reported 194 ms P50 and 220 ms P95. Desktop capture and presentation were exercised on ARM64.

## Native application on the Honor internal display

The ARM64 release-mode Tauri app and the packaged Shared Core came from `945a2d130e35b1d8b2853d4d2c4c060501df5bf6`. Their SHA-256 values were `455ee7994da3837906b03e1ec6febac0542351cf205cd29e2bbf4774d881fb68` and `733fbad20050ae314ea11aec47ab52d64a0b6e1bbc9f1f38c0b091cedf9ff18e`. The private app profile used Automatic, production OCR, an English-to-Chinese authored video, and the 3120 × 2080 internal panel at 200% scaling. Process identity and the production subtitle plate were observed independently.

A fresh app profile and empty asset partition showed Welcome and the model terms. After consent, the fixture made previously downloaded, verified assets available in a sibling Core partition. Production Setup imported those files, checked the workers on this PC and completed in 74.97 s from the Setup click. The first Start used NPU. The production plate displayed 28 translated updates. End-to-end latency for those completed cues was 774 ms P50 and 1,198 ms P95. Stop returned in 854 ms and Start was acknowledged in 182 ms. This run covers first-time setup with reusable assets, including app verification and UI. The previously published model was not fetched again.

![Four observed stages of the native Setup wizard](automatic-profile/first-setup.gif)

With the reviewed accelerator already installed and a valid device cache, the app selected NPU and translated on HTP0. Terminating only that worker during playback started the owned Adreno worker after 8.52 s. The first matching translated text appeared on the subtitle plate after 25.99 s. Eighteen post-fault translations reached the plate during the run. Across both sides of the fault there were 21 translations, with 1,025 ms median and 1,692 ms P95 pipeline time for completed cues. The time through the interruption is reported separately because completed-cue latency alone would hide the gap. Stop returned in 857 ms and the next Start was acknowledged in 143 ms.

![Authored subtitle rendered by the production plate after NPU loss](automatic-profile/recovered-subtitle.png)

On a returning base-only profile, Start showed the optional 108 MiB offer after 545 ms. Skip went straight to the installed Adreno worker, with no download or calibration in that Start. GPU startup took 15.48 s. The plate showed 26 translated updates (991 ms median, 1,877 ms P95 pipeline latency). Stop and Start succeeded and the prompt stayed dismissed. Settings still offered the optional component.

## Interrupted upgrades

During the native upgrade test the candidate at `e9f09cb` reached its three-minute budget, returned to the installed GPU, published local translations and completed Stop and Start without repeating the offer. Its Windows directory entry showed 1,378 bytes. A repeat run established that directory entries can report stale sizes for an open file: the entry showed 6,890 bytes while a shared read handle already measured 8,270,991 bytes. The earlier directory observation cannot establish a CDN stall. A separate timed fetch received 3.67 MB of the canonical 13.5 MB asset in 30 s. The former three-minute cap for 112.6 MB can reject a healthy slow connection.

The follow-up at `945a2d1` gives optional transfers a five-second connection timeout and ten seconds per period without data. It retains three resumable attempts and the pinned hashes and license-notice checks. An active transfer can continue for up to 30 minutes. The CPU/GPU installer retains its existing transfer policy. A loopback proxy then accepted connections without returning data. The updated Core returned `ENGINE_DOWNLOAD_REQUEST` after 21.23 seconds across three connections and suppressed the repeat offer.

![Upgrade choice on the built-in Honor display](automatic-profile/upgrade-offer.png)

The live follow-up verified and unpacked the first official ZIP. At the end of the 865-second interactive test window the second transfer still progressed, with 33,714,896 bytes retained. At 10% it showed a 1,973-second ETA for that file. The test host stopped that run; the app had not reported a network failure. This informed two changes: the model and accelerator use the same localized minute/hour formatting, and an explicitly accepted accelerator download has a one-hour ceiling (108 MiB takes about 57 minutes at 32 KiB/s). The short connection and inactivity policies still apply. First-time Setup keeps its original overall budget; once the mandatory files are verified, expiry in the optional stage leaves a usable base installation.

## Distribution

The apps fetch original upstream archives on eligible devices. Core installs only the pinned subset with its license notices. This feature adds no vendor binary to the Store or GitHub app packages. The signed v73 image and started NPU device remain prerequisites. The [existing distribution review](2026-12-05-snapdragon-automatic.md) identifies the included files, vendor notices and model terms. An eligible device can obtain the optional two pinned ZIPs (112,588,240 bytes combined). The app verifies the files and license notices using the existing Core installer. Both apps need a reviewed Core release advertising the capability and their normal consumer lock updates before users receive these controls in distributed packages. The existing Settings → Compatibility path keeps CPU-only operation available.
