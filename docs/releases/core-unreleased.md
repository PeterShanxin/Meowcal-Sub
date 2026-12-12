# Meowcal Core — unreleased

## Fixes

- Optional Snapdragon NPU runtime: the once-only offer is now recorded per Core version. An upgrade that lands in a new storage partition without the runtime can offer it again at Start (#528).
- Logs record NPU qualification (with the detected SKU and driver), the offer outcome, why an optional install was skipped, the calibration candidates and the selected backend with each trial's latency (#528).
