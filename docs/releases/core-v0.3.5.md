# Meowcal Core 0.3.5

## Fixes

- First-time engine and model downloads no longer hit a total deadline while data is still arriving (#600).
- The downloader can compare eligible sources and switch when the alternate sustained rate is materially higher. Eligible partial progress is retained; the finished artifact is still checked against its expected size and SHA-256.
- Short interruptions retain bounded automatic retries. After a prolonged outage, Retry can resume from the retained partial download.
