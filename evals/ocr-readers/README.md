# Subtitle reader admission

## Embedded detection cost

For a focused Windows x64 CPU comparison, run the offscreen playback below
from the repository root. Build each revision with
`cargo build --locked --release --manifest-path core/Cargo.toml --bin meowcal-core`.
Keep both executables in a scratch directory and run from the matching Core
version. The scripts use Windows fonts, PowerShell and Node.

```powershell
$bench = "evals/ocr-readers/detection"
$scratch = "C:\tmp\detection"
& "$bench/playback.ps1" "$scratch\base.exe" "$scratch\before.jsonl"
& "$bench/playback.ps1" "$scratch\candidate.exe" "$scratch\after.jsonl"
node "$bench/compare.mjs" "$scratch\before.jsonl" "$scratch\after.jsonl"
```

Each run sends the four-thread embedded reader 240 ordinary and 384
changing subtitle strips at authored 250 ms steps, as fast as Core can read
them. The changing sequence repeats four times per language to reduce timing
noise. The three warmups are separate. Windows process CPU time covers all
Core threads. Its coarse ticks make the mean across a run more useful than
individual readings. Repeat in reverse order to check drift.

Another 36 pairs add an upper line at six opacities over an unchanged line.
These probes count only toward accuracy. The comparison requires identical
input hashes, at least 30% lower ordinary mean CPU time and at most 5%
higher changing mean CPU time. No group
may add character edits (Unicode NFC, including spaces and line breaks) or
lose a baseline line on any read. A line matches when fewer than half its
characters need edits. Inspect every reported text difference for missed or
late lines, including partial reads and splits. A new line outside existing
boxes must appear immediately. This measures raw Core output before the
app's filters. Use the native gate below for reader admission and overlay timing.

The strips above are synthetic. A real film rarely stays still enough for Core
to reuse a detection, so compare CPU time on one as well. `film.py` burns
authored lines into a stretch of a film, plays it to each build at four reads
a second and compares every reply with the first build's:

```powershell
python "$bench/film.py" "$scratch\film.mp4" --start 28 --seconds 40 --storage "$scratch\film-core" "$scratch\base.exe" "$scratch\candidate.exe"
```

Use a film that may be reused, such as Tears of Steel (CC BY 3.0, Blender
Foundation), and keep it out of the repository. Core's reading rate is fixed
here. The app can read more often when reads get faster, so measure the app
too before claiming a saving during playback.

## Preregistered second round

The [forty-line runner](round2/README.md) contains the current commands,
workload checks and Latin error categories.

Round 1 scored every read against the cue visible at capture start, including
cue changes. Its point estimates are historical. For round 2, reserve 40 new
authored lines per language across four fixed clips of ten lines. The original
four held-out lines are retired. The numerical limits and the two-second cue
duration in `gate.json` stay fixed. Run each clip at normal speed, with two
independent baseline and two independent candidate playbacks in ABBA order.

At 12 frames per second each cue has 24 frames. Fade for three frames on
each end. Frames 4 through 19 (zero-based, inclusive) are settled. The other
eight frames include the fades and the adjacent guard frame on either side.
Use the frame presented at capture start, count every held-out read once,
and report each group separately. Missing settled reads count as one empty
reading for that cue and session. Overlay delivery and timing cover both
groups. The distinct-readings limit uses the settled group.

For each reader, draw 10,000 bootstrap samples with seed 48102. Within each
of the four clips, sample ten line IDs with replacement. A line carries all
its reads and both sessions together. Each sample recomputes total character
edits divided by reference characters and exact lines divided by scored
reads. Report the 2.5th and 97.5th percentiles (linear interpolation).
These intervals describe line sampling within the four scenes on this host.
Report each baseline run, their signed difference and sample variance in
squared percentage points. Two runs give only one independent difference.

Pass only if the settled CER upper bound is at most 5%, the settled exact
lower bound is at least 70%, and all the other frozen limits pass. A wholly
failing quality interval or a failed timing, stability or overlay limit
means fail. Otherwise a crossing interval is inconclusive. A missing
baseline leaves the paired decision pending, including when standalone
pack quality is measurable. Do not admit from a partial or contaminated run.

Check for competing work before every comparison and throughout playback.
Any foreign build or translation server invalidates the whole comparison,
including an idle foreign translation server. Other foreign processes using
at least one logical core in aggregate across two successive two-second
samples also invalidate it. Restart the full comparison after the host clears.
Keep only process classes, sample counts and aggregate load in public evidence.

**Prospective acquisition clarification.** The initial continuous trial
played four clip files back-to-back in each leg. After repeated host-load
rejections, use the individual clip as the complete four-leg comparison:
practice cue, ten lines, fresh baseline/candidate/candidate/baseline
sessions. All four preassigned clips must complete cleanly to decide a
language. A failed load check discards that clip's entire comparison.
Accumulate B1 over the four first baseline sessions and B2 over the four
second baseline sessions. Confidence intervals still resample all forty
line IDs within their original clip strata. The new campaign starts from
empty storage for measurements. Report the earlier clean Korean pack-only
trial as a separate observation. No earlier readings enter the new campaign.

## First-round protocol

Each row of [dialogue.tsv](dialogue.tsv) is original fictional dialogue. Only the practice column may be used to develop or tune the gate. The four other lines are held out together, including both sizes, every font, and all frames of each cue. Changing a threshold or tuning against those lines requires a new held-out set.

[gate.json](gate.json) fixes the limits, cue duration and run order. Replay the same burned-in clip in a fresh session for each leg. Compare native release builds on the same machine and screen region with the same CPU translation profile. The baseline is embedded v6 except for Korean, which requires the installed Korean Windows reader. New v6 sources have two independent runs of the same reader in each role. An unavailable baseline leaves the comparison unverified.

Score each capture by the cue visible when capture started. Compare the complete confidence-filtered line in Unicode NFC, including case, spaces and punctuation. Pool edit distances over reference code points for CER (character error rate). Count empty reads as deletions and include them in the distinct strings per unchanged cue. A cue with no capture counts as one empty reading. Count a correct cue once per playback if the native overlay receives a translated update with the exact source for that capture. Exclude the practice warmup from scoring. Report cold reader initialization and first read separately. Use the sample median and nearest-rank p95 over held-out capture-to-recognition times. A missing leg, capture failure or missing measurement cannot pass.

Admission requires all quality and timing limits and at least as many correct overlay cues as the paired baseline. Evaluate each language separately on each architecture. An installed Windows reader gets its own comparison. The raw local records stay with the generated media. Publish hashes, cue IDs, counts, decisions and timings.

## Fixtures

The 960 × 540, 12 fps ferry crossing is drawn by `media.py`. The quay, sail,
water and all dialogue are project-authored and distributed under the
[repository license](../../LICENSE). There are no external clips. Each video
contains the practice cue and four held-out cues burned into the pixels.
Windows Presentation Foundation shapes and outlines the glyphs using the
spike's rendering method. The synthetic practice images cross 32 and 48 px,
plain and seeded noisy backgrounds, and up to two installed Windows families
whose glyph maps cover the text. The clip alternates the two sizes and uses the
second family for the last two cues where available. The media manifest lists
the families and SHA-256 hashes for every image and clip. Font binaries come
from the licensed Windows installation. Microsoft permits rasterized captions
in video. [Windows font licensing](https://learn.microsoft.com/en-us/typography/fonts/font-faq)

## Native run on x64 or ARM64

Use a physical Windows 11 desktop with a visible, unlocked primary display,
a native Rust MSVC toolchain and Windows SDK, PowerShell 7, Node with npm,
Python 3.11 or later with Pillow, and FFmpeg with libvpx-vp9. Use the
architecture-matched Core pinned in `config/meowcal-core.lock.json`. Close programs covering the fixture.
The player marks the strip edges with two colors. Every timed read verifies
both in the actual Windows capture. Allow about 1.4 GB for engine files plus
build outputs. Use a new scratch output name for each native run.

Run in PowerShell from the repository root. These commands also give the
ARM64 procedure. Keep the installable-capability inventory from an elevated
PowerShell if available. The preparation command always reports the installed
WinRT OCR languages. Korean requires an installed Korean reader to finish
the comparison.

```powershell
Get-WindowsCapability -Online -Name 'Language.OCR*' | Select-Object Name, State
```

On ARM64, use native ARM64 Node, Python, Rust and Core. Check that
`node -p process.arch` prints `arm64` and that `rustc -vV` reports the
`aarch64-pc-windows-msvc` host. Use the same Windows fonts and record the
generated media hashes. Install Pillow in the evaluation Python environment
with `python -m pip install Pillow`.

```powershell
$root = 'C:\tmp\481'
New-Item -ItemType Directory -Force "$root\temp" | Out-Null
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $env:LOCALAPPDATA 'ms-playwright'
$env:LOCALAPPDATA = "$root\local"
$env:APPDATA = "$root\roaming"
$env:TEMP = $env:TMP = "$root\temp"
$env:MEOWCAL_LOG_DIR = "$root\logs"
$env:CARGO_TARGET_DIR = "$root\target"
if ([Runtime.InteropServices.RuntimeInformation]::OSArchitecture -eq 'Arm64') { $env:CARGO_BUILD_JOBS = '1' }
npm ci
npx playwright install chromium
npm run build:web
$env:TAURI_CONFIG = '{"identifier":"com.meowcal.sub.reader-eval.dev"}'
cargo build --manifest-path src-tauri/Cargo.toml --locked --release --features ocr-reader-eval,tauri/custom-protocol --bin meowcal-sub --example ocr_benchmark
Remove-Item Env:TAURI_CONFIG
$app = Join-Path $env:CARGO_TARGET_DIR 'release\meowcal-sub.exe'
$core = (Resolve-Path 'src-tauri/resources/core/meowcal-core.exe').Path
python -X utf8 evals/ocr-readers/prepare.py $core $root
python -X utf8 evals/ocr-readers/media.py "$root\media"
node evals/ocr-readers/run.mjs --app $app --core $core --root $root --output practice --tag en --reader embedded --practice
node evals/ocr-readers/run.mjs --app $app --core $core --root $root --output native
python -B -X utf8 evals/ocr-readers/score.py "$root\native" "$root\scores.json"
python -B -X utf8 evals/ocr-readers/practice.py $root "$root\native" "$env:CARGO_TARGET_DIR\release\examples\ocr_benchmark.exe" $core "$root\practice-scores.json"
python -B -X utf8 evals/ocr-readers/publish.py "$root\scores.json" "$root\practice-scores.json" "$root\readers.jsonl" "$root\table.md"
```

The reader option accepts `embedded`, `pack:ID`, or `windows:INSTALLED-TAG`.
Omit the reader and tag for the matrix. A fresh app and OCR session run each
leg. After an interrupted run, repeat with `--resume` on the same hardware.
The runner keeps finished legs and requires matching commits and hashes.
The practice command checks raw strip recognition on the synthetic frames.
The same CPU HY-MT model translates the actual admitted cues. To hold
the offered translation load constant even when a reader returns nothing,
the runner also submits one fixed translation request at every held-out cue
onset. Its succeeded requests and latencies are recorded. The app uses two
PP-OCR threads with CPU translation and a 250 ms starting capture period.
The overlay receipt is matched to its originating capture ID. The test measures
delivery of a translation with the correct source. Semantic translation
quality and physical overlay composition require separate checks.

The opt-in feature reads the bench configuration from scratch. The normal
application uses the released source list. Raw reads, overlay payloads and
generated video stay in scratch. Only the scored counts, timings, hashes and
method belong in public evidence.
