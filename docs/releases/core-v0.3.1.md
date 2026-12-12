# Meowcal Core 0.3.1

First setup no longer depends on reaching Hugging Face or GitHub. If the official model download cannot be reached, Core downloads the same HY-MT file from Tencent's ModelScope mirror, pinned to a fixed revision, and installs it only after its size and SHA-256 match the trusted value. A partial download from one source is never reused for the other. Each Core package now carries the verified llama.cpp base runtime for its architecture, so setup no longer downloads it separately from GitHub. The optional Snapdragon accelerator is unchanged. API 1 is unchanged.

Recognition packs now install the verified model and dictionary together. Core keeps models installed by 0.3.0 and supplies their dictionaries offline. Check & Repair restores both files from local copies and reports `recognitionPacks` state `needsDownload` when it needs a fresh model. Only an explicit `ocrPackInstall` can download a recognition model.
