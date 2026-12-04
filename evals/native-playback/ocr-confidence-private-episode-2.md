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

This comparison validates line-level decisions only. It does not show how
many translations the filter would prevent or delay, nor that all real
subtitles survive. Keep the candidate out of the default path until ordered
cue replay and checked visual ground truth cover those outcomes.
