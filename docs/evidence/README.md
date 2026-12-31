# Verification evidence

This directory contains privacy-safe, reproducible release evidence. Subtitle
evaluation reports include only authored case IDs, architecture, engine/model
identity, output shape, validator decisions, and latency. They intentionally
exclude OCR source text, model output text, configuration paths, and machine
identifiers.

[Automatic calibration on ARM64 and x64](2026-12-06-automatic-profile.md) records backend selection, upgrade behavior, cached startup, and recovery with the same HY-MT GGUF.

## Publishing evidence

Every published evidence file or PR evidence section states:

- **Commit:** the exact tested commit, and the build mode (debug or release,
  installed package or checkout build).
- **Environment:** device or CPU, architecture, RAM, GPU and driver, Windows
  build, display scaling, and the **Profile** and **Text recognition** setting.
- **Method:** the validation layer from
  [Evaluation and validation](../../evals/README.md#choose-a-validation-layer),
  the fixture or case set, warmup, timing boundaries, and sample count.
- **Results:** counts per authored cue or case, and p50, p95, and maximum for
  timings.
- **Limitations:** what the run does not cover, such as the other
  architecture, untested media, or a skipped manual gate.

Keep private material out of this repository and out of PR text: original
films and episodes, their subtitle text and translations, screenshots of them,
band logs recorded with `MEOWCAL_BAND_LOG_TEXT=1`, and hand annotations of real
media. Publish aggregate counts and timings instead. Screenshots are public
only when they show authored fixtures, such as the
[band gate](../../evals/band-gate/README.md), or the app's own UI. Prefer
authored fixtures and the policy replay so others can reproduce a result
without the private material.

## Recorded evidence

[Subtitle latency on NUC and Honor](2026-12-31-subtitle-latency.md)
compares early confirmation, overlapping translation and streamed previews
with the existing behavior in both clients.

[The Snapdragon X Elite translation study](2026-12-28-snapdragon-translation.md)
compares GenieX 0.12.1 and 0.14.0 on Hexagon and tests the Adreno Q4_K
kernel on the same HY-MT model.

[Settings kept across upgrades](2026-12-24-settings-upgrades.md) loads the
settings files that 20 releases since 0.6.0 wrote, in both directions.

[ARM64 detector experiment](2026-12-23-arm64-detector.md) compares RTen and
a single cached NPU input size with concurrent GPU translation. It includes
paired frame timings and an offline replay of the routing decisions.

[Windows x64 startup and capture](2026-12-18-nuc-startup-and-capture.md)
compares three app revisions with official Core 0.3.5, repeats the new
changes on ARM64 and checks the follow-up fixes on Windows x64.
The [source Core report](2026-12-18-nuc-core.md) covers verification,
translation, idle CPU time and an OCR experiment we withdrew.

[Windows ARM64 startup and capture](2026-12-17-startup-and-capture.md)
covers the Home picker, live translation and capture memory. The separate
[Core readiness and memory report](2026-12-17-core-readiness-and-memory.md)
measures asset verification, first translation and prompt reuse.

[Per-clip subtitle reader comparisons on x64](2026-12-12-ocr-reader-intervals-x64.md) report settled accuracy intervals, baseline repeatability, transition reads and whole-path delivery for the completed forty-line comparisons.

[Forty-line continuous playback on x64](2026-12-12-ocr-reader-continuous-x64.md) records clean Filipino and Korean comparisons with settled and transition reads, line-bootstrap intervals and baseline repeatability. The [four-line comparison](2026-12-11-ocr-readers-x64.md) is superseded for admission.

[Arabic-script recognition order on x64](2026-12-12-arabic-pack-x64.md) measures crop time and reading order on 80 fictional frames, then classifies the remaining errors on those frames and 96 fresh ones.

[All 38 HY-MT targets on x64 CPU](2026-12-11-hy-mt-targets-x64.md) records two authored sentences per target, corrective prompts, and native English-to-Indonesian capture and display.

[Windows subtitle inference architecture](2026-12-05-inference-runtime-architecture.md) compares the current server, a direct C worker, Snapdragon HTP and alternate backends on authored subtitle workloads.

[ARM64 CPU translation with subtitle history](2026-12-05-arm64-cpu-context-replay.md) measures the 35-character control and the first short cue after a timeout, including the context actually sent to the model.

[Same-cue CPU racing on a fixed subtitle timeline](2026-12-05-arm64-cpu-hedge.md) compares the adaptive primary with a single-threaded same-cue challenger and records the immediate short cue after dual timeouts.

[ARM64 CPU cancellation and the following subtitle](2026-12-04-arm64-cpu-cancellation.md)
measures cancellation during prompt processing and the first translation after
a real CPU timeout.

`2026-07-31-arm64-subtitle-eval.json` was generated with:

```powershell
.\scripts\run-subtitle-eval.ps1 -Live -Runs 3 `
  -ReportPath .\docs\evidence\2026-07-31-arm64-subtitle-eval.json
```

`2026-08-01-arm64-subtitle-eval-after-extract.json` is a follow-up run after
the compatibility-command extraction. All 33 translated attempts passed the
quality grader, but this run measured p50 807 ms and p95 1,842 ms, just over
the approved warm-model budgets. It records a current budget exception, not a
performance improvement claim.

`2026-08-01-arm64-subtitle-eval-parallel1-warmup.json` is a comparable run after
the app-owned runtime was constrained to one server slot and the evaluator
added a fixed warm-up request. All 33 translated attempts passed the quality
grader; p50 was 660 ms and p95 was 3,558 ms. The matching pre-change run in
`2026-08-01-arm64-subtitle-eval-auto-warmup.json` measured p50 841 ms and p95
4,091 ms. This is a measured ARM64 improvement in median latency, but the p95
budget exception remains open and this is not x64 or capture-to-overlay
evidence.

`2026-08-01-arm64-package.json` records the locally generated ARM64 MSI and
NSIS artifacts. Reproduce it with:

```powershell
.\scripts\build-package.ps1 -Architecture arm64
```

The package report proves artifact generation and hashes only. Installation,
upgrade, repair, uninstall, and first-run behavior remain manual Windows gates.

`2026-08-01-arm64-tauri-window-smoke.json` records a fresh launch of the
current ARM64 Tauri debug binary after the managed-start UI change. The window
created once at a responding final rectangle; this is only a window smoke and
does not prove OCR, capture, translation, overlay, or episode behavior.

`2026-08-01-arm64-managed-start-smoke.json` records the stronger Tauri path:
with the app-owned runtime stopped, clicking Start Translation started and
warmed HY-MT, entered the running state without showing the warm-up modal, and
stopped the pipeline cleanly. The normal tray-close behavior keeps the app
alive; explicit process cleanup was verified separately. OCR, overlay, and
episode validation remain separate gates.

`2026-08-01-arm64-ocr-alias-smoke.json` records the live Windows OCR readiness
check: the app selected `zh-CN` while Windows reported the equivalent installed
tag `zh-Hans-CN`, with no false "not installed" warning. Recognition and overlay
rendering remain separate gates.

`2026-08-03-arm64-ocr-preprocessing-ab.json` answers the first question in
issue #53: whether hard binarization is what splits Chinese glyphs into their
radicals. It is not. Across three subtitle runs captured during live playback,
binarization lost 4.9 points of character accuracy on a low-contrast blue
background and gained 15.0 on a red one, and radical splitting appeared under
every variant including no preprocessing at all. The shipped default was left
unchanged. Reproduce it with:

```powershell
$env:MEOWCAL_OCR_AB_FRAME = "<directory of captured frames>"
$env:MEOWCAL_OCR_AB_TRUTH = "<what those frames say>"
cargo test --lib preprocessing_variants -- --ignored --nocapture
```

Ground truth is supplied at run time and not stored. The report keeps accuracy
figures, frame counts, and run shape only.

The `Windows Packages` workflow also produced the native x64 MSI and NSIS
artifact bundle on `2883966` (run `30699524713`, artifact
`meowcal-sub-x64-packages`). This proves x64 package generation only; it does
not prove x64 runtime behavior, performance, or installer lifecycle behavior.

`2026-08-05-arm64-engine-thread-sweep.json` picks the engine's `--threads`
value from measurement rather than intuition, and records a counter-finding.
llama.cpp's unset default was the slowest configuration tested on an idle host
(443ms median, 19.3 tok/s); eight threads held a loaded p90 of 377ms where six
reached 3814ms and the default 22695ms. Eight was chosen for that reason.

The counter-finding matters more than the choice: capping threads does **not**
fix the tail. Every setting tested, including the chosen one, still produced
single calls between 53 and 86 seconds under sustained load, which refutes the
thread-barrier explanation originally offered in issue #60. The translation
slot's own deadline is what bounds that outage. Reproduce with one server per
setting on a spare loopback port:

```powershell
llama-server.exe -m <model> --port 11440 -c 2048 -ngl 0 --jinja --no-webui `
  --parallel 1 --threads <N>
```

Twelve lines per setting on one 12-core machine, so the loaded maxima are
single observations and the cores-minus-four rule is extrapolated from a single
core count. Because of that last point the rule is applied only on `aarch64`,
where it was measured; elsewhere `available_parallelism` counts logical CPUs and
"cores minus four" could exceed the physical core count outright.

`2026-08-05-arm64-abandoned-request-frees-slot.json` checks the claim the
translation deadline rests on: that abandoning a request also stops the engine
generating. It does. Disconnecting mid-generation made llama-server log `cancel
task`, release the slot 9ms later having stopped at 307 tokens rather than
running to `max_tokens`, and start the next request 5ms after that.

This deserves its own file because the deadline's value depends entirely on it.
If the server finished abandoned work instead, the next line would queue behind
it and miss its deadline too, and the overlay's "engine is falling behind" hint
would become permanent rather than occasional — the deadline would buy staleness
protection and no throughput at all. Decided from the server's own log rather
than client timing, which cannot tell a cancelled generation from a fast one.

`2026-08-07-arm64-host-cross-builds-x64-package.json` answers the question the
self-hosted runner migration (#82) turns on: whether one Windows ARM64 host can
produce a correct x64 package, or whether x64 packaging needs its own machine.
It can. A cold `build-package.ps1 -Architecture x64` on the Snapdragon X Elite
host produced both bundles with updater signatures in 11.5 minutes, and the
packaged executable's PE machine type is `0x8664`, so it is genuinely x64 rather
than an ARM64 binary carrying x64 file names.

The same file records the second half of the answer: an x64 Rust test binary
_executes_ on that host under Windows emulation. That is what lets CI keep the
x64 coverage the hosted runners used to provide instead of trading it for ARM64
coverage. Emulation runs one way only, so the reverse does not hold and an x64
host cannot stand in for this one.

`2026-09-28-context-leakage-arm64.json` records issue #243 native capture,
OCR, managed HY-MT, and overlay validation at runtime commit `7ae2777`.
Both authored 120-second fixtures passed at 1x with context enabled and disabled:
30/30 equal-width cues and 5/5 recovery cues per setting. All 70 subtitle
translations were manually checked without observed previous-cue leakage.
The matching equal-width and recovery PNGs show only authored fixture content.
Two suspected replays recovered successfully in 629 ms and 733 ms. The report
records allowed negative warmup admissions and excluded interrupted attempts.
Earlier native evidence remains available at commit `65065bb`. The final runs
make no general latency improvement claim.

The [recovery success](2026-09-29-context-recovery-success-arm64.png) and
[recovery failure](2026-09-29-context-recovery-failure-arm64.png) screenshots
validate the overlay presentation at `a3ce353` on Windows 11 ARM64 build 26200,
125% scaling. The existing isolated development executable from `7ae2777`
(SHA-256 `d0acb87c4062699b4136f724bdec779a04f0c5d9ac1f6eb1d4515d7f87400722`)
loaded the updated frontend into its native Tauri WebView2 window. Controlled
`translation-update` events exercised successful replay recovery, failed retry,
and the next normal subtitle. Recovery showed a green, readable notice that
context is off for the session; failure retained the unavailable error state;
the next normal subtitle cleared the notice. The text fit a 520-logical-pixel
subtitle area. These checks cover native presentation, not new capture, OCR,
or model inference; the earlier end-to-end evidence covers the unchanged
translation runtime. Full `scripts/verify.ps1` passed on the updated source:
538 app unit tests, 456 frontend tests, and six browser/Rust bridge smoke tests,
plus Core, IPC, command, lint, build, and audit checks.

The [October overlay toolbar preview](2026-10-04-overlay-toolbar-browser.png)
shows the earlier style and exit controls in Chromium at 200% device scale.
Browser tests for the pill toolbar check the round ends and that it takes the
pointer at 100%, 125%, 150%, and 200%. The small-region test also checks the exit error
and retry. Native WebView2 appearance and DPI still require Windows validation.

The [subtitle FIFO screenshot](2026-11-09-subtitle-fifo-native.png) and the
[v0.9.1 screenshot](2026-11-10-v0.9.1-native.png) show the authored band-gate
fixture during native Windows capture, recognition, managed translation, and
overlay display. In the v0.9.1 frame, the overlay still shows the previous
cue's translation while the next source line is visible: the previous line is
still within its reading time. The cue counts and latency
results behind them are recorded in
[pull request #315](https://github.com/PeterShanxin/Meowcal-Sub/pull/315);
these images are not throughput or accuracy evidence by themselves.

The [slow-translation notice](2026-12-18-slow-notice-after.png) screenshots,
with the [faded](2026-12-18-slow-notice-after-faded.png) and
[Porcelain](2026-12-18-slow-notice-after-light.png)
([faded](2026-12-18-slow-notice-after-light-faded.png)) variants and the
[previous island](2026-12-18-slow-notice-before.png), and the 420-pixel
[narrow layout](2026-12-18-slow-notice-narrow-after.png) beside its
[clipped predecessor](2026-12-18-slow-notice-narrow-before.png), show the overlay in
Chromium after authored lines marked slow, using the browser-test fixture.
They show layout only. The [native WebView2 notice](2026-12-18-vm-slow-notice-on.png)
and the [same line after it cleared](2026-12-18-vm-slow-notice-off.png) come from
a Windows 10 22H2 x64 virtual machine (4 vCPU, 8 GB) running the portable build
on CPU with the translation engine held to one core, over an authored test
window. The per-line timings are in
[pull request #611](https://github.com/PeterShanxin/Meowcal-Sub/pull/611).
