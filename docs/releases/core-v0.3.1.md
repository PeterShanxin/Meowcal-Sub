# Meowcal Core 0.3.1

First setup no longer depends on reaching Hugging Face or GitHub. If the official model download cannot be reached, Core downloads the same HY-MT file from Tencent's ModelScope mirror, pinned to a fixed revision, and installs it only after its size and SHA-256 match the trusted value. A partial download from one source is never reused for the other. Each Core package now carries the verified llama.cpp base runtime for its architecture, so setup no longer downloads it separately from GitHub. The optional Snapdragon accelerator is unchanged. API 1 is unchanged.
