# Core OCR performance verification

See [Evaluation and benchmarks](../evals/README.md) for the full validation matrix.

The [Windows resource audit](evidence/2026-12-05-suite-resource-audit.md) measures full Sub 1 playback, PP-OCRv6 output allocation and short-text inference on Snapdragon and native x64.

Core's process boundary is accepted only with comparable latency and recognition
evidence. [ADR-0004](adr/0004-versioned-meowcal-core.md) defines the budgets.
The benchmark excludes screen acquisition, translation and native presentation;
it includes each product's preprocessing, recognition passes, transport and
result selection. It cannot establish full-episode UX by itself. For where this
benchmark fits among the other validation layers, see
[Evaluation and validation](../evals/README.md#choose-a-validation-layer).

The Sub 1 driver defaults to Windows OCR with a language tag. To compare the
embedded PP-OCRv6 reader across Core versions, build the example once and pass
it as both `--baseline` and `--candidate`. Add `--engine ppOcrV6`,
`--baseline-core <base.exe>` and `--candidate-core <branch.exe>`. Run once at
saturation and again with `--interval-ms 250`. Each lane also accepts an explicit
`--baseline-reader` or `--candidate-reader` of `embedded`, `pack:ID` or a Windows
language tag. Use `--storage` for the store prepared with `ocrPackInstall`.
The [OCR stability experiment](plans/2026-11-05-ocr-stability-experiment.md)
measures reader stability separately.

## Per-language pack budgets

Measure the subtitle strip from the start of native capture through Sub 1's
confidence filter with CPU translation running at the same offered load. Use
two PP-OCR threads beside CPU inference. The GPU profile uses four and needs a
separate comparison. Compare against embedded v6 on the same clip and
hardware. Korean requires its shipping Windows reader as the baseline.

The allowed median increase is the greater of 10 ms or 15% of baseline.
The allowed p95 increase is the greater of 15 ms or 20%. The share of reads
above 250 ms may increase by one percentage point. Report initialization,
first read, sample count and maximum alongside these limits. Count correct
source cues received by the translating overlay. A candidate must preserve
that count and have a median of at most two distinct readings per settled cue.
Across 40 held-out lines, the upper 95% confidence bound for settled CER
must be at most 5% and the lower bound for exact lines at least 70%. Report
transition reads separately. The [preregistered amendment](../evals/ocr-readers/README.md#preregistered-second-round)
defines uncertainty and repeatability. Run the
[native reader gate](../evals/ocr-readers/README.md) on each architecture.
The [first four-line x64 comparison](evidence/2026-12-11-ocr-readers-x64.md)
records the original point estimates.
The [forty-line x64 evidence](evidence/2026-12-12-ocr-reader-intervals-x64.md)
records the amended decisions and the paired whole-path latency results.

## Recognizer pack crop timing

With the [spike models and synthetic frames](plans/2026-12-11-ocr-language-pack-spike.md#reproduction-and-limits)
under `C:\tmp\ocr-spike`, run the offline pack checks from the repository root:

```powershell
cargo test --offline --locked --release --manifest-path core/Cargo.toml --lib real_pack_ -- --ignored --nocapture --test-threads=1
```

Each pack prints ten crop times in milliseconds at two threads after one warm-up,
with the detector outside the timer and no translation worker. The Korean check
compares complete frames after two partition upgrades and rollback. The
[x64 measurements](evidence/2026-12-11-ocr-packs-x64.md) include the seven crop
distributions and the embedded-reader comparison. Reader admission requires the
full application measurements in [ADR-0012](adr/0012-downloadable-ocr-recognizer-packs.md).

## Repeatable comparison

Use identical Windows hardware, installed OCR languages and synthetic fixtures
for both versions. Stop task-owned builds before measuring; retain slow samples.
Record the baseline commit, candidate commit and executable SHA-256 values.
Run release builds in baseline/candidate/candidate/baseline order. Warmup is
explicit and first-call/initialization timings remain separate from steady state.

Sub 2's own `scripts/benchmark_core_ocr.py`, in the Meowcal Sub 2 repository,
generates Latin, Chinese, colored, blank and large-region fixtures, including
packed BGRA files and their checksums. Its
`--baseline`, `--candidate`, `--core` and `--output` arguments select independent
checkouts and the built Core. The baseline needs its original `winocr` dependency.
Each worker verifies the imported package path, so an editable Python install
cannot silently substitute the other checkout. A nonzero exit reports a budget
or recognition mismatch; raw samples are retained in the output directory.
Run the default saturation test and a separate `--interval-ms 250` comparison
for the normal four-per-second cadence. Keep both reports: pacing must not hide
a regression under sustained work.

For Sub 1, build `src-tauri/examples/ocr_benchmark.rs` with
`cargo build --manifest-path src-tauri/Cargo.toml --release --features core-source-candidate --example ocr_benchmark`.
The explicit feature keeps this candidate comparison independent of the reviewed
release lock used by product builds.
Build the same example in a separate pre-Core checkout, omitting only the two
Core registration and shutdown statements. Keep all recognition calls and
measurement code identical, and use the same release profile.

This repository's `scripts/benchmark_core_ocr.py` drives the two Sub 1
examples. It reads a `fixtures.json` with exactly the `latin`, `large`,
`color`, `chinese` and `blank` fixtures and their `.bgra` files beside it, such
as the Sub 2 fixture output. Set `MEOWCAL_CORE_EXECUTABLE` to the candidate
Core's absolute path and invoke:

```powershell
python scripts/benchmark_core_ocr.py `
  --baseline <baseline-example.exe> --candidate <candidate-example.exe> `
  --fixtures <fixtures-directory>/fixtures.json --output <new-output-directory> `
  --runs 100 --warmup 5
```

The Sub 1 driver exercises default preprocessing, raw recognition and three-pass
selection. It compares text, lines, rectangles and frame width, including warmup
results. Both drivers retain P50, P95, maximum and the proportion exceeding
250 ms. Empty output is permitted only for the blank fixture. A successful run
establishes parity on that fixture matrix and host, not OCR accuracy for all
subtitle styles or another hardware architecture.

## Release evidence

The native gate additionally covers capture scaling, changing/blank/repeated
frames, language changes, cancellation and recovery, and the selector/overlay
during real playback. Record architecture and Windows build for each run.
Windows x64 emulation or hosted ARM64 CI does not establish physical x64 or
Snapdragon performance respectively. Keep unresolved budget failures and manual
gates visible in the Draft PR until directly verified.
