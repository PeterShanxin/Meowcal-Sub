# Meowcal Core 0.3.7

## Fixes

- First-time setup no longer stops at the translation model step on a slow or busy disk. Core now reports progress while it verifies the downloaded model and while it downloads the optional acceleration files, so the app no longer treats those steps as a stalled install (#633).
