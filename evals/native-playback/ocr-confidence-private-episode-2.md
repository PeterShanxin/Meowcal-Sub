# OCR confidence replay: real-media case, 愚者之夜 episode 2

A maintainer supplied a private 24:21 recording of a Windows x64 development
run on the same hardware used for the initial native checks. The app used the
scored PP-OCR Core, with threshold filtering disabled and Verbose logging on.
The original video, raw OCR, subtitles, and logs are not repository fixtures or
redistributable artifacts.

- Reference build: `6fec4c13805da078f1bbc23bc2db6591f147554d` (#396).
- Use the second capture, not the earlier Basic-log capture. Start the comparison
  at the recording's start, excluding earlier setup. Compare the same observations
  in order, not separate playback runs.
- Filter-off keeps all OCR lines. Filter-on applies the candidate decision only
  to valid aligned line scores: remove if
  `detection^0.10 * recognition^0.90 < 0.612`.
- The selected log window has 8,761 OCR frames, including 3,800 text-bearing
  frames and 301 successful translation output events reported by the baseline
  pipeline. The score-only replay removes 38 lines across 38 frames, leaving
  32 of those frames empty. This is not a count of on-screen false positives.
- Targeted checks: a document scene contains an unrelated two-character OCR
  result for eight consecutive frames (scores 0.544–0.580; all rejected).
  A genuine brief single-character reply was recognized on four frames
  (0.983–0.985; all retained). In an apparently blank interval an incorrect
  character occurs six times; some of its scores exceed the threshold, so the
  proposed filter does not reliably block that recognition.
- Align the recording to the session using matching genuine cues rather than
  the filename timestamp alone. A few seconds of offset can make a real cue
  appear to fall in a blank interval if not corrected.

## Full input replay and screen evidence

- The original recording was decoded at its exact 40,689 video-frame
  timestamps with no skipped or duplicated timestamps. Source and overlay
  review indexes cover all frames. This verifies coverage; it does not
  label all frames as dialogue, blank, or non-dialogue text.
- Offline runs reused all 8,761 ordered observations through the project's
  confidence, line cleanup, band tracking, and queue admission logic. The
  translation model and UI were not rerun; completions were synthetic.
  The baseline aligned 298 of 302 live admissions within 140 ms; it is
  not an exact reproduction of the app's timing.
- With subtitle-mode settings consistent with that alignment, the replay
  admitted 301 cues with the confidence gate off and 300 with it on. The
  only eliminated admission was a visible no-subtitle false popup around
  04:49. One opening-credit admission changed text. A second visible
  false popup around 20:35 still reached the queue, about 0.76 s later.
  A verified genuine single-character reply retained its admission time.

## Aligned episode reference and replay comparison (2026-12-05)

- Aligned a Simplified Chinese episode reference with exact visible source
  text at widely spaced recording times. Matched 282 in-recording
  reference entries to exact normalized OCR input at least once in their
  aligned intervals (including credits or on-screen notes, not 282
  dialogue lines). The last source dialogue is in the recording. One
  later credit lies outside it.
- Inspected every representative from both full-frame review indexes
  (697 source, 529 overlay). Representatives establish their own visual
  states only. Checked source timing against the reference, including
  short cues between representatives, and sought the original recording
  for the unmatched replay events and changed genuine timing.
- Confirmed four visible no-subtitle false popups in the baseline video.
  The filter replay blocks one and retains three, including one retained
  false admission shifted later by about 0.76 seconds. Compare
  **4 observed false popups** with **3 retained false admissions in
  replay**, not with a new screen recording.
- Across the whole ordered replay, 299 matched admissions keep the same
  normalized text. The other changes are one blocked false admission and
  an altered opening-credit admission. No additional whole genuine
  subtitle was dropped in this replay. One genuine cue was admitted
  about 0.63 seconds later and another about 0.22 seconds sooner.
  Existing baseline failures and mixed-text translations are not a new
  effect of the filter.
- The baseline real app log contains 302 admissions and 301 successful
  translated completions. It is not identical to the replay, and there
  is no filter-on screen recording or measured filter-on visual recall.

Keep the candidate out of the default path. This episode shows a modest
false-trigger improvement with a genuine timing tradeoff, not a flat
improvement for every cue.
