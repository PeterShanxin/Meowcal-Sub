# Meowcal Core 0.3.8

## Improvements

- The PP-OCRv6 text detector uses fewer temporary buffers on the CPU. The model, input size and detection thresholds stay the same (#638).
- Automatic translation can reuse a matching device comparison from an earlier Core version of the same app. It checks the selected worker with a real translation before use (#649).

## Optional GPU text detection

- Sub 1 uses the CPU by default. With **GPU text detection** turned on, Core can use DirectX for supported two-area and four-area PP-OCRv6 layouts on Windows x64 and ARM64. This uses more memory and leaves the translation device unchanged (#666, #682).
- Core checks the selected graphics adapter, available memory and detection results. It uses the CPU during preparation and falls back to the CPU if a check fails or the GPU takes too long. **CPU compatibility mode** keeps both text detection and translation on the CPU.
- In the [two-area playback check](https://github.com/PeterShanxin/Meowcal-Sub/pull/682), DirectX took over on the x64 NUC. On the ARM64 Honor laptop, text detection returned to the CPU and translation continued on the GPU. Results depend on the device and driver.

## Fixes

- If a later setup step fails, Core keeps the downloaded model and verifies it before trying again (#650).
- Core checks download responses before appending to a partial model. It can switch to a faster source if that would finish the download sooner (#651, #652).
- Setup identifies the source of a download failure and distinguishes an engine that closed from one that took too long to start. Core waits up to five seconds for another program to release a busy file (#653, #654, #647).
