# Meowcal Core 0.3.3

## Features

- Korean now lists the downloadable PP-OCRv5 reader before Windows OCR. Automatic can try the pack first and keep Windows OCR as a fallback.

- `status` reports `downloads`: the HY-MT model size, whether the runtime is bundled or its download size, whether the engine is already verified, and the optional Snapdragon NPU download size when this PC would get it. Sub 1 first-run Setup lists each download from it (#488). API 1 is unchanged; the field is additive.

## Fixes

- Optional Snapdragon NPU runtime: the once-only offer is now recorded per Core version. An upgrade that lands in a new storage partition without the runtime can offer it again at Start (#528).
- Logs record NPU qualification (with the detected SKU and driver), the offer outcome, why an optional install was skipped, the calibration candidates and the selected backend with each trial's latency (#528).
- Automatic recalibrates once. It favors lower worker CPU time and memory when both warm test lines finish within 400 ms each. If every option misses that budget, the fastest one wins. Logs explain the choice (#546).
- During automatic calibration, the app can show which translation option is being tested. The app log records the trial results and whether a later start reused the saved choice (#524).
- The Korean, East Slavic, Cyrillic, Thai and Tamil readers can download from PaddlePaddle on ModelScope if Hugging Face is unavailable. Both copies must match the same size and SHA-256 (#531).
- Setup download errors identify the failed component and source host without exposing URL paths or query strings (#531).
