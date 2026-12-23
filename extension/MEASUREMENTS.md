# Downloaded AI model measurements

2026-12-23. Chrome for Testing 159.0.8154.112, headless, Linux cloud VM, Intel
Xeon 2.80 GHz, 4 cores, 16 GB. No Windows computer and no GPU.

The browser's built-in translation has no numbers here. Chrome for Testing
cannot download its language packs.

## Speed and size

| Direction | Download | First line | Median line | 95th percentile | Added memory |
| --------- | -------- | ---------- | ----------- | --------------- | ------------ |
| en → zh   | 36.7 MB  | 1.4 s      | 47 ms       | 84 ms           | 538 MB       |
| zh → en   | 49.9 MB  | 1.7 s      | 48 ms       | 78 ms           | 715 MB       |
| ja → en   | 48.7 MB  | 1.6 s      | 37 ms       | 77 ms           | 713 MB       |
| ko → en   | 48.2 MB  | 1.7 s      | 57 ms       | 106 ms          | 713 MB       |
| en → ja   | 36.2 MB  | 1.4 s      | 52 ms       | 81 ms           | 538 MB       |
| en → ko   | 49.9 MB  | 1.8 s      | 46 ms       | 68 ms           | 707 MB       |
| ja → zh   | 85.4 MB  | 2.8 s      | 97 ms       | 222 ms          | 1162 MB      |
| ko → zh   | 85.0 MB  | 2.8 s      | 95 ms       | 190 ms          | 1159 MB      |

- **First line** is the median of three browser starts with the model already
  downloaded. It includes loading the model and excludes the network.
- **Line** times cover 12 subtitle lines in five passes, after one warm-up pass.
- **Added memory** is the growth of the extension process.

## Quality

Twelve original subtitle lines per direction, 96 in total: greetings, idioms,
names, numbers, long sentences, fragments, questions, and slang. One reviewer
read each line once. This is a judgement, not a benchmark score.
[measurements.json](measurements.json) holds every line, its translation, and the
judgement. It shows the model's own punctuation, which the extension now corrects
for Chinese and Japanese.

| Direction | Good   | Understandable, partly wrong | Wrong  |
| --------- | ------ | ---------------------------- | ------ |
| en → zh   | 4      | 3                            | 5      |
| zh → en   | 4      | 5                            | 3      |
| ja → en   | 8      | 1                            | 3      |
| ko → en   | 4      | 2                            | 6      |
| en → ja   | 5      | 4                            | 3      |
| en → ko   | 3      | 4                            | 5      |
| ja → zh   | 6      | 3                            | 3      |
| ko → zh   | 2      | 4                            | 6      |
| **Total** | **36** | **26**                       | **34** |

Plain sentences translate well. Idioms and slang mostly fail, and often read
fluently while being wrong: "He bailed on us" became 他最后一刻向我们下了保释, and
"船到桥头自然直" became "the boat to the bridge head naturally straight".
