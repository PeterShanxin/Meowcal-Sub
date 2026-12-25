# Meowcal Core 0.3.9

## Improvements

- On x64, the embedded CPU reader can reuse the text positions of a white subtitle while it stays still, for up to three more reads within one second. In an 80-second playback of white subtitles over a moving background, the CPU time of Core fell from 108 to 50 seconds, and all 20 lines were shown (#705).
- Core checks the whole area on every read. New text, a fade or a changed stroke starts a full detection at once, and recognition always reads the current picture.
- Coloured subtitles, areas with more than two lines, GPU text detection and ARM64 keep a full detection on every read.

## API

- `hello` advertises `ocrSubtitleArea` on x64. A client can then send `subtitleArea` with an embedded CPU subtitle read. The [Core guide](../../core/README.md) says when to use a new ID. Clients that do not send it see no change.
