# Automatic translation calibration

The candidate keeps the production HY-MT1.5 1.8B Q4_K_M GGUF and the signed runtime manifests from [#420](https://github.com/PeterShanxin/Meowcal-Sub/pull/420). The two apps negotiate the optional `automaticProfile` capability with Shared Core. A released Core without that capability keeps its original startup flow. The translation worker remains isolated so it can be restarted after a fault.

## Measurement method

The comparison uses release-mode Core executables from `22d30be` and `e9f09cb`. The model SHA-256 is `4383ac0c3c8e476de98ff979c2a3f069f8c4fb385e7860cf2d28da896cc477c7`. ARM64 uses llama.cpp b10155 with Adreno OpenCL, or b12948 with the GenieX 0.12.1 signed Hexagon v73 files. The x64 control uses the pinned b10155 Vulkan worker.

For a fresh, private storage partition with the verified model and runtime, run the [API benchmark](../../evals/runtime-architecture/check_automatic.py) with `--core EXE --storage-root DIR --version 0.2.4 --action ready --output RESULT.json`. Use `--action calibrate` to force the short comparison. The harness requests three authored Chinese-to-English subtitles four times, with temperature zero, at most 35 output tokens and one request at a time. Translation latency includes the Core protocol round trip, generation and validation. Startup is timed separately. P95 is nearest rank, so it equals the maximum for 12 requests.

Calibration uses two different fixed prompts. Each candidate must complete both and preserve their expected meaning. The selection compares the slower of the two calls. Within 15% of the fastest result it favors lower worker CPU time, then lower private commit. CPU time is aggregated across threads. Private commit omits shared graphics memory. Neither counter measures total device power.

## Windows x64

A ROG NUC15JNKU7X4 (Core Ultra 7 255HX, 32 GB, Windows 11 build 26300) had both Intel UHD and an RTX 5060 Laptop GPU. The NVIDIA driver was 32.0.16.2140. Core tried the CPU and the runtime's Vulkan0 adapter. The GPU probe took 96 ms for its slower cue, versus 347 ms on CPU. Across the two probes the worker used 63 ms and 9,469 ms of CPU time respectively. Worker private commit was 1,471 MiB on GPU and 391 MiB on CPU. The optional component was ineligible, with no prompt and zero download bytes.

| Build and state | Ready from a fresh Core | Calibration | Subtitle P50 | P95 / maximum | Normal completions |
| --- | ---: | ---: | ---: | ---: | ---: |
| #420, existing Automatic | 2,992 ms | — | 59.5 ms | 84 ms | 12/12 |
| Candidate, explicit calibration | 2 ms with the selected worker warm | 5,806 ms | 56.5 ms | 65 ms | 12/12 |
| Candidate, fresh Core using cache | 2,895 ms | — | 58 ms | 66 ms | 12/12 |

All 12 translations matched the #420 output exactly in both candidate runs. Both versions ran the same GPU worker. These short runs establish the cost of selection and cache reuse on this machine. Differences of a few milliseconds are too small to establish a faster translator. The old and candidate Core binaries had SHA-256 `07d932482da8e92e5243fc9f8ef0899221c966c053618b15edb5039879e89093` and `1ed24f26c821da95cec765b1a51e53258c3af5bf3f0a0447bf5b7cbf030d57bc`. Desktop capture and presentation were exercised on ARM64.

## Distribution

The release manifests and model licenses are unchanged. An eligible device can obtain the optional two pinned ZIPs (112,588,240 bytes combined). The app verifies the files and license notices using the existing Core installer. Both apps need a reviewed Core release advertising the capability and their normal consumer lock updates before users receive these controls in distributed packages. The existing Settings → Compatibility path keeps CPU-only operation available.
