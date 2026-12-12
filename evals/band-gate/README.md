# Native subtitle band gate fixture

Open [`index.html`](index.html) directly in a browser. It is self-contained: there are no network requests, bundled assets, video files, or runtime dependencies.

The page shows a moving synthetic scene with a fixed subtitle band near the bottom. Use the **120-second equal-width check** for a focused 30-event pass (30 authored English cues at four seconds each), the **120-second visible text and dialogue** for in-band labels, and the **300-second sustained check** for a repeatable 5-minute pass. `1x live` preserves the authored timings; `2x review` and `10x smoke` are for checking the page mechanics. Keep **Repeat** enabled when sampling a short section. Disable **Repeat** for a scored run.

The subtitle card keeps a 720px logical width for one-line and two-line cues. The equal-width scenario keeps rendered English text at similar lengths while avoiding padded spaces or a claim that OCR sees a fixed text width. The focused equal-width and negative-band runs use English source text so native OCR comparison is unambiguous. The sustained run includes Chinese cues; select Chinese as the original subtitle language before using those segments as evidence. PP-OCRv6 needs no Windows language; with **Windows OCR**, install the matching Windows OCR language first. The timelines also cover slow cues, short negations, numeric text, blank intervals, and reappearance after a blank. The scene also includes text outside the marked card. Only the selected band is scored.

[The timeline](scenarios.json) uses stable IDs so old recordings can be scored again.
The `negative-band-recovery-120s` fixture puts the watermark, timer and credits
inside the subtitle band before five lines of dialogue. The legacy `negative`
label identifies these visible elements. It does not mean they must be hidden.
Forwarding them is allowed, including after the old warmup interval.
The report retains the post-warmup counts for comparisons.

The **30-second rapid dialogue** adds one-second English cues with negations,
changed numbers and returning text. The **12-second single-character Chinese
dialogue** covers meaningful one-glyph replies. Run both at 1x with Repeat off
and a different target language when validating realtime cue handling. These
measure the full native path; the deterministic policy replay lives in
[`evals/realtime-subtitles`](../realtime-subtitles/README.md).

For a native pass:

1. Open `index.html` and select a scenario.
2. Wait until Home offers **Start translation**, choose it, and confirm a subtitle area over the marked subtitle band with **Confirm and start**. Keep the full subtitle card in the area and avoid relying on the page event log as OCR input.
3. Start the fixture at `1x live`. Record the tested commit and build mode, architecture, Windows build, **Profile** and **Text recognition** engine, scenario, capture dimensions, and the application band log.
4. Check each cue against `scenarios.json`, including slow cues, line-count changes, Chinese text and reappearance after a blank.

Enable local gate evidence before launching the development application:

```powershell
New-Item -ItemType Directory -Path .local -Force | Out-Null
$env:MEOWCAL_BAND_LOG = Join-Path (Get-Location) '.local/band-gate.jsonl'
$env:MEOWCAL_BAND_LOG_TEXT = '1'
.\dev-tauri.cmd
```

Use a new log filename for each application launch. Select the matching source
language, keep **Translate any text** off, and wait until Home offers
**Start translation** before starting each translation session. In the fixture's browser console, save
`JSON.stringify(window.fixture.readState(), null, 2)` after completion.
Check `scenarioId` against the selected scenario before comparing results.

To record translation evidence, run this once in the development application's
main-window developer console before starting capture, then save
`JSON.stringify(window.bandGateTranslations, null, 2)` after completion:

```javascript
window.bandGateTranslations = [];
await window.__TAURI__.event.listen('translation-update', event => {
  window.bandGateTranslations.push({ receivedAt: Date.now(), payload: event.payload });
});
```

These logs contain source and target text. Keep them outside version control;
publish aggregate results and screenshots of the authored fixture only.

The page's `data-role`, `data-expected`, `data-cue-id`, `data-onset`, and
`data-duration` attributes expose authored state for inspection. The event log
is an operator aid; it does not prove Windows capture, OCR, native overlay, or
application-level translation.


The 30-second paused subtitle change holds one cue for twenty seconds, then
changes `sailor` to `tailor` at the same position. Both cues must translate once.

## Offline gate report

After a native run, save the content-aware application band log as JSONL with a `capture_utc_ms` field recorded before capture/OCR on every gate frame, and save `window.fixture.readState()` as `fixture-state.json`. The state must come from a completed 1x run with Repeat disabled. The report rejects older logs that only timestamp processing completion. It uses `timeOriginMs + runStartedAtMs` to align authored onset windows with the UTC gate frames:

```powershell
node .\evals\band-gate\report.mjs .\gate-log.jsonl .\fixture-state.json .\translation-events.json
```

The report reads only `kind: "gate"` entries from a mixed JSONL log and compares normalized OCR source text per authored cue. Raw OCR lines establish recognition; admission evidence must use the frame's `admitted_texts: string[]`, containing only the lines forwarded by the native filter. A missing `admitted_texts` field makes the report partial, and a partial forwarded line cannot admit a multi-line cue. The report records missed and correctly admitted cue IDs and computes first-correct-OCR to first-admission p50/p95 delays.

Negative admissions are counted only when non-empty forwarded text appears after each segment's warmup allowance. A negative segment also needs at least two non-empty post-warmup frames spanning at least half of its remaining authored interval; empty OCR frames do not prove sustained exclusion.

When translation events are supplied, each subtitle needs a nonempty target with
`displayState` set to `translated` and the matching original. Each distinct
watermark or credit name also needs at least one matching translation in its
segment. Repeated events are counted separately. A numeric clock can be
forwarded or translated but needs no translation. A gate-only report cannot
prove that a translation appeared.

The capture time is `payload.timestamp - payload.totalMs`. A result from a cue
captured before a blank still belongs to that cue, even if its translation
arrives later. Each authored blank needs sample coverage. A nonempty target
from a blank capture fails the end-to-end check, even if the gate log shows no
forwarded text. An empty frame with no target is normal.

Warmup and coverage start with recognized in-band text: the authored static
text, a four-digit timer, or one of the authored credit names. A preceding cue
or text captured from another window cannot establish coverage.
Its duration uses the gate's monotonic `ms` observation clock, matching the
filter; varying OCR latency must not move a frame across the warmup boundary.
Missing or decreasing negative observation timestamps make the report partial.
Capture UTC still assigns authored segments, measures coverage and aligns
translation latency. Fixture onset drift beyond 250ms makes the report partial,
since nominal timestamps can no longer reliably identify the visible cue.

Forwarding text from a blank capture fails the OCR check. The event log does
not establish how long an earlier translation stayed visible on the overlay.

The deterministic report checks run in `npm run test:frontend`, or separately:

```powershell
node --test .\evals\band-gate\report.test.mjs
```
