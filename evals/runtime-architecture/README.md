# Subtitle inference architecture probes

See the [architecture report](../../docs/evidence/2026-12-05-inference-runtime-architecture.md) for the decision and [numeric samples](samples.csv) for request-level and playback observations. All source sentences in [the case set](cases.json) were authored for this evaluation. Use a temporary lab directory with a separate output for each run. Keep downloaded binaries, cache, unfiltered JSON, subtitle text and model files outside Git.

## Build on Windows ARM64

Use native ARM64 Python and a native ARM64 MSVC developer shell with the C++17 tools. The harness uses `psutil`. Playback adds `Pillow` with HWND capture support and `tokenizers`. The optional ONNX probe needs `numpy`, `onnxruntime`, `tokenizers`, and the matching native `onnxruntime-qnn` package for a strict HTP test. The measured environment used Python 3.14 ARM64, psutil 7.2.2, Pillow 13.0.0, tokenizers 0.23.3, NumPy 2.5.5, ORT 1.32.0, QNN 2.8.0 and ORT GenAI 0.20.0. Start with an isolated virtual environment. Runtime-only replay does not open a desktop window.

1. Acquire the Q4_K_M GGUF from the [Core manifest](../../core/config/engine-manifest.v1.json) and verify the exact SHA-256 and size. `scripts/core-runtime-bundle.ps1` writes the matching b10155 runtime archive. Extract the runtime into a scratch directory. The `--runtime` path must contain `llama-server.exe`; retain all adjacent backend libraries. The normal product installation is also usable read-only. Never replace its files.
2. Download the [pinned llama.cpp source](https://github.com/ggml-org/llama.cpp/tree/1cbfd1988311775425d36c0ce066590f7d3049cf). Copy `include/llama.h` and `ggml/include/*.h` to a flat scratch include directory. Build the direct C worker against the DLL exports. Use the [official GenieX 0.12.1 ARM64 SDK](https://github.com/qualcomm/GenieX/releases/tag/v0.12.1) for the second worker. SDK ZIP SHA-256 `cf15287f393edce2ffabed278b2004ca210790e57020de6af627d5b41b761799`. Extract it, then use the SDK directory containing `include` and `lib`. Verify the catalog signature on `lib/llama_cpp/libggml-htp.cat` before loading it. Use the installed stock DSP driver.

```powershell
# Set these paths to the independently verified artifacts.
$harness = Resolve-Path .\evals\runtime-architecture
$lab = Join-Path $env:TEMP "meowcal-runtime-replay"
New-Item -Type Directory -Force $lab | Out-Null
# $runtime, $model, $headers and $sdk point to the extracted files above.
& "$harness/build-direct.ps1" -Headers $headers -Runtime $runtime -Output "$lab/build"
& "$harness/build-direct.ps1" -GenieX -Headers "$sdk/include" -Runtime "$sdk/lib" -Output "$lab/build"
$common = @("--model", $model, "--runtime", $runtime, "--tokens", "$lab/tokens.json", "--rounds", "2")
python "$harness/compare.py" server-cache @common --output "$lab/server.json"
python "$harness/compare.py" direct @common --worker "$lab/build/direct.exe" --output "$lab/direct.json"
python "$harness/compare.py" htp @common --sdk $sdk --worker "$lab/build/geniex-worker.exe" --output "$lab/htp.json"
```

Generate `tokens.json` using the server first. It calls the pinned model's chat template and tokenizer, verifies the tokens on every later server run and sends the same IDs to each backend. For the uncached comparison use `server` in A/B/B/A order with `direct`. For an SDK comparison substitute `sdk-gpu` or `sdk-cpu` for `htp`. Use `--rounds 48` for 384 timed calls or `--idle-seconds 20` for the residency/release snapshot. One additional warmup is excluded in all cases. Server results contain a terminal EOG ID; strip it before comparing against the direct worker, which suppresses EOG. The vendor callback returns UTF-8 fragments; compare the combined translation. Raw logs may contain local paths and model output.

For the small deployment trial, copy `lib/geniex.dll` and the **entire** `lib/llama_cpp` subtree, preserving its catalog, device images and neighboring DLLs, into a scratch SDK root. Point `--sdk` there and keep the worker outside the SDK tree. The experiment did not require the separate QAIRT plugin. Recheck signing, notices, redistribution rights and supported hardware before shipping any subset.

### One-cue replay without Python

Place the built `geniex-worker.exe`, the SDK's reduced `lib/` tree, the baseline `tokens.json` and [run-htp.ps1](run-htp.ps1) together. Run `.\run-htp.ps1` in PowerShell 7 on the qualified Snapdragon, or pass `-Model` with the reviewed GGUF path. The script checks the model digest and catalog signature, translates the authored clock-tower cue through HTP0, and releases the worker. A local evaluation archive containing those files was extracted and executed on the reference laptop. It is 15,283,016 bytes, SHA-256 `1cf1ebb932b7b3c92223dbddd1ce49e15159c05e3c69764bf0dad39451bbe761`. The model remains in its existing location.

## Official HTTP route

Use an extracted official 0.12.1 ARM64 CLI. For this optional experiment set `USERPROFILE`, `LOCALAPPDATA` and `APPDATA` for the test process to a dedicated scratch profile and its `local` / `roaming` directories. Set `GENIEX_PLUGIN_PATH` to the scratch SDK's `lib`, `ADSP_LIBRARY_PATH` to its `lib/llama_cpp` and prepend both to that process's `PATH`. First copy the GGUF into a new, otherwise empty scratch directory. These environment settings are process-local; a global install is unnecessary.

```powershell
& $cli pull meowcal/hymt:Q4_K_M --model-type llm --local-path $directoryContainingOnlyTheCopy
python "$harness/probe_http.py" --cli $cli --sdk $sdk --profile $scratchProfile --name meowcal/hymt:Q4_K_M --log "$lab/http.log"
```

The probe requests NPU compute, binds an ephemeral loopback port, uses the chat-completions route and terminates its child. Add `--check-recovery` to close a stream after its first content fragment, qualify the same service, terminate it during a second stream and qualify a fresh service. Local import creates a second cache copy. Product integration must resolve ownership of that copy, idle unload, forgotten registrations, cleanup, CORS and the wider service endpoints. Users should never have to issue CLI commands.

## Other probes

- For the [pinned community ONNX export](https://huggingface.co/onnx-community/HY-MT1.5-1.8B-ONNX/tree/2f11819b25de08cecd344735cdfa5136ade41a67), put `model_q4.onnx`, `model_q4.onnx_data`, `config.json` and `tokenizer.json` in the same directory. Graph and external data SHA-256 are `9ffed3b4d2321e42e4c79b970ee73ff80bd10fd4f89208a2b6ee6a5ef59b800c` and `ab975a558df7dbb1ed863d983e8d530e85eeb16de6f7028542b9c0af9a2222eb`. Run `python onnx_decode.py cpu --model PATH/model_q4.onnx --tokens PATH/tokens.json --output PATH/onnx.json`; switch to `htp` to require strict QNN placement and reject CPU fallback. This simple loop materializes KV outputs each step. Vendor-fused GenAI decoding is a separate implementation.
- For x64, use native Python with the same case set and model digest. Pass `--x64 --device Vulkan0` or `--x64 --device CUDA0` to `compare.py server-cache`. Extract the exact b10155 CUDA build and matching CUDA redistributable into a private runtime directory and include their DLL directories in the test process PATH. Use `--microbatch 128` for the companion optimization check; the backend comparison fixes 512. Keep all tests sequential on each host.
- For live playback, generate the default [rapid-dialogue-30s fixture](../native-playback/README.md). Use a verified, unlocked internal screen and a current desktop-awake probe JSON with accurate physical coordinates. Add `--rounds 0 --video PATH/fixture.mp4 --probe PATH/probe.json --core PATH/meowcal-core.exe --tokenizer PATH/tokenizer.json`; the tokenizer must match the GGUF. The test requires shipping Core 0.2.3 and the English PP-OCRv6 models. It creates only a non-activating test player on the internal display, verifies HWND ownership and geometry, and times a dispatcher acknowledgement. Stop if the screen is in use or layout changes. The test does not drive the Tauri UI.
- To aggregate raw JSON, run `python summarize.py --output samples.csv RUN1.json RUN2.json`. Use a unique descriptive name for each run. Blank CSV fields indicate an unmeasured metric. In playback rows `index` is the source cue index. Use all scheduled cues, including OCR misses, as the denominator for timely displays.

Run `python nvidia_telemetry.py board.csv python compare.py ...` on a single-GPU test host with nvidia-smi for whole-board telemetry. With matplotlib installed, `python plot_latency.py samples.csv latency.png` regenerates the matched distributions. Per-run arrays in `runs.jsonl` are [median, nearest-rank p95, maximum]; timings are milliseconds, memory is MiB and CPU time is seconds.

On the reference Snapdragon with EMI counters, add `--rounds 0 --energy-cues 24`. After one unmeasured translation the harness holds the warm process idle for eight seconds, translates 24 cues on fixed two-second slots, then holds it idle for another eight seconds. It reads cumulative SYS, USB input, GPU and CPU-cluster rail energy at the boundaries. `runs.jsonl` carries exact interval duration, joules and mean watts. The rail trial requires these hardware counters. Whole-system readings already include component loads.

For the native ORT GenAI comparison, install `onnxruntime-genai==0.20.0` in the same environment and run `python genai_decode.py --model PATH/model_q4.onnx --tokens PATH/tokens.json --output PATH/genai.json`. The temporary config maps the inspected graph and its 32 key/value pairs to the native decoder. It copies the graph and external tensor file into a temporary directory and removes them after use; reserve 1.5 GB of free space. Config preparation is outside the timed session-construction interval.

## Shared Core and native Automatic acceptance

Build each Core with the same release profile. Provide an isolated storage root with the reviewed HY-MT installation. Install the optional package once through Core's explicit install method on the qualified device. Run the actual Sub 2 client in its project Python environment, changing the expected backend and binary between trials.

```powershell
python ./evals/runtime-architecture/consumer_cues.py --sub2-source $sub2 --core $core --version 0.2.4 --storage-root $scratch --client sub1 --expect npu --output $result
```

Use `--client sub2 --bge` with an isolated LOCALAPPDATA containing Sub 2's reviewed BGE runtime to check both models concurrently. The replay stores the binary digest, eight authored inputs' output, completion reason and wall time. See the [native Automatic comparison](../../docs/evidence/2026-12-05-snapdragon-automatic.md) for the release-app protocol and results.
