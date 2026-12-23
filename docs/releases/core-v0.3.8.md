# Meowcal Core 0.3.8

## Improvements

- The PP-OCRv6 text detector uses fewer temporary buffers on the CPU. The model, input size and detection thresholds stay the same (#638).
- Automatic translation can reuse a matching device comparison from an earlier Core version of the same app. It checks the selected worker with a real translation before use (#649).

## Fixes

- If a later setup step fails, Core keeps the downloaded model and verifies it before trying again (#650).
- Core checks download responses before appending to a partial model. It can switch to a faster source if that would finish the download sooner (#651, #652).
- Setup identifies the source of a download failure and distinguishes an engine that closed from one that took too long to start. Core waits up to five seconds for another program to release a busy file (#653, #654, #647).
