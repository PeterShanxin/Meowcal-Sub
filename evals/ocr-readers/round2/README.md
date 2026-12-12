# Forty-line subtitle reader gate

Use the [round 2 amendment](../README.md#preregistered-second-round) for admission.
The corpus has four groups of ten distinct lines for each of 33 languages.
Each group accompanies a separate generated clip of a post office, garden,
clock shop or market. Each clip starts with the same two-second practice
cue. All four legs of a clip must pass the host-load check together when
both readers are available. Both repeats cover forty lines across four clips.
Film, dialogue and drawing code use the repository license. Fonts come from
Windows. The renderer verifies glyph coverage before drawing each family.

## Run the native comparison

Follow the [native build and isolated storage instructions](../README.md#native-run-on-x64-or-arm64)
through `prepare.py`. Use a visible desktop and a dedicated scratch directory.
Reuse already installed scratch packs and the pinned CPU translation model.
The Windows OCR capability must be installed by the owner if needed.
Do not install Windows capabilities as part of a run.

```powershell
python -m venv --system-site-packages "$root\reader-venv"
$py = "$root\reader-venv\Scripts\python.exe"
& $py -m pip install Pillow
& $py -B -X utf8 evals/ocr-readers/round2/media.py "$root\round2-media"
& $py -B -X utf8 evals/ocr-readers/round2/blocks.py "$root\round2-media"
& $py -B -X utf8 evals/ocr-readers/round2/run.py $root "$root\round2-native" $app $core
& $py -B -X utf8 evals/ocr-readers/round2/score.py "$root\round2-native" "$root\round2-scores.json"
& $py -B -X utf8 evals/ocr-readers/round2/publish.py "$root\round2-scores.json" "$root\round2-tables.md"
```

Pass `--tags ar,fa,ur,ug` to `media.py` to encode and plan only those
languages. Repeated tags are encoded once. The manifest and the run identity
then list exactly those tags. See the [x64 Arabic pack results](../../../docs/evidence/2026-12-12-arabic-script-readers-x64.md).

The runner reads Windows process IDs, parent IDs and CPU counters in one
snapshot through the Windows Performance Data Helper API. It checks for a
quiet host, prepares one idle app and CPU translation service per leg, and
takes another three clear samples before starting the first OCR reader.
Each app has a separate WebView and free service port. Only one reader and
translation queue runs at a time. Other apps remain parked until the last
leg ends. The guard records the parked servers' CPU use as well. During
playback it excludes the acquisition process and its
children (player, app, Core and translation server) from foreign CPU usage.
Translation servers and compiler processes block immediately when observed.
The guard stores sample counts, the highest observed foreign CPU usage in
logical cores, and interference classes. It records a rejected comparison
and repeats all its legs. After interference it finishes the current leg,
skips any remaining legs and waits for a full quiet minute before retrying.
On interruption repeat the same command. Completed
clean comparisons can be reused only with matching inputs and binaries.
Every participating session must also finish one fixed translation request per
held-out line. A missing or failed request invalidates the entire clip comparison.
The runner records the number of incomplete sessions and retries all its readers.

Each cue has 24 video frames. Number them from zero, with three fade-in,
18 opaque and three fade-out frames. The two guard frames next to fades
are transitional. A capture is matched to the most recently displayed
video frame when capture began. Cold startup and practice reads are outside
the quality denominator. Both phases still count toward timing and translated
overlay receipts. A missing settled cue/session receives one deletion-only
reading. Transitional accuracy uses only actual transitional reads.

When all forty sampled lines are exact, every bootstrap resample is also
exact. The percentile interval then collapses to one value. That result
describes this corpus. Previously unseen lines can still produce errors.

For the Latin baseline tables the scorer aligns the reference and observed
Unicode NFC strings by minimum edit distance. Ties prefer a diagonal match
or substitution, then deletion, then insertion. Every edit has one category.
Empty reads charge every deleted character to **empty read**. Other edits
are classified in order as whitespace, case, diacritic, punctuation, letter
substitution, letter deletion, letter insertion or other. Diacritics use
Unicode decomposition plus explicit base-letter equivalents for ł, ı, đ and ø.
The tables give individual character counts. The top substitution pairs
are illustrative and contain only individual glyphs. Repeated frames of
one misspelling can contribute several edits to the same category.
