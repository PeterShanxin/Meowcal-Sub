# ADR-0015: One session reads several subtitle areas it finds itself

**Date:** 2026-12-18  
**Status:** Accepted  
**Decision owners:** Meowcal Sub maintainers  
**Related:** #57, ADR-0007, ADR-0011

## Context

A session used to read one rectangle the user drew before translation could
start. That fails in three ordinary cases: a video with a second line of text
somewhere else on the screen (a narrator's caption, a sign, a speaker label), a
subtitle that moves when the player changes size, and a first-time user who
does not yet know they are expected to draw anything.

Two constraints shape the answer. Recognition is the expensive step: reading a
whole 4K screen every sample would cost several times what reading a subtitle
band does. And whatever finds subtitles will sometimes be wrong, so the user
must be able to overrule it at any moment without fighting it.

Measured on the x64 reference machine with a two-track test video (English to
Simplified Chinese, GPU translation):

- The bottom track was found 1.5 to 3 s after Start, as soon as its first line
  was on screen, and the top track 10 to 20 s after Start, once its text had
  changed once.
- Every line shown after both areas existed was read and translated (26 of 26
  in a 75 s run).
- Median time from a line appearing on screen to its translation: 0.68 s
  before this change with one drawn area; with it, 0.71 s for one drawn area,
  0.78 s for one found area while finding runs, and 0.95 s for two areas.
- A first version read the whole screen in one request. Core reads one picture
  at a time, so every scan held the areas' reads up for over a second and the
  median rose to between 1.0 and 2.0 s. That is what the band-by-band scan
  below fixes.
- With two areas and finding on, recognition used 9.5% of 20 logical cores,
  against 5.4% for one drawn area before this change, and no measurable extra
  memory.
- Before the filters below existed, a scan with the overlay visible to screen
  capture took the island's own text and a settings window in the user's
  language for subtitles, and those used up every automatic slot.

## Decision

A session captures the whole monitor and reads a set of **areas**, each with
its own lane: its own subtitle-band filter, change detection and translation
queue. Areas are either **found** by Meowcal or **drawn** by the user, and the
two are managed by different rules.

Finding is a second, slower reader on the same frames:

- With no area yet, a scan reads a downscaled copy of the whole screen every
  0.7 s. Once an area exists the scan must not keep it waiting: Core reads one
  picture at a time. The screen is cut into five overlapping bands and a scan
  reads one band, at the smallest size subtitles still read at, in the pause
  between two reads of the areas. A pass over all bands takes 2 s for the
  first 20 s of a session and 5 s after that, and the scout is shown the
  screen once per pass.
- Within a band only the parts whose picture changed are read again; the
  lines in the rest are remembered. A still desktop costs almost nothing.
- The areas' pace follows their own capture and recognition time. Time spent
  waiting behind a band does not count, so scanning cannot slow the pace.
- The scout proposes a place when its text is replaced by different text at
  the same spot, or when it is a short line centred low on the screen. A block
  counts as replaced only when none of its lines resembles the lines before, so
  a meter whose numbers move or a label that flickers is not a subtitle.
- Only text in the source language's writing system is considered. Text on
  Meowcal's own island and plates is skipped by position: the overlay reports
  where they are drawn, because it can be visible to screen capture.
- At most six areas exist in a session. The user sets how many Meowcal adds
  by itself: 1 to 6 or no limit, 2 by default.
- A found place is shown and translated from its first line. Titles, menus
  and watermarks are sorted out by when an area goes, not by a wait before it
  shows.
- Found areas go without a prompt. An area that reads no line for 20 s is
  removed as a wrong guess; one whose first line still stands 15 s later with
  no new line and no blank moment is removed as a title, menu or watermark; one
  with no new line for 60 s is removed unless the user gave its subtitle a
  place or joined it; at the limit, an area silent for 6 s (at most one line
  shown) or 15 s gives way to a subtitle seen changing elsewhere. A removed
  place keeps the lines it read (up to 8 places), and a new line there brings
  the area back, which handles a subtitle that only appears now and then.
- A found area is resized to its text: it grows as soon as text is read partly
  outside it, and shrinks only once the place has settled.

The user's edits win and are never undone:

- Drawing, moving or resizing an area makes it the user's. A drawn area is
  never removed automatically.
- Removing an area keeps finding away from that spot for a minute, longer each
  time. Removing the same spot twice in five minutes, or a drawn area staying
  silent for 90 s, produces a suggestion on the island. Found areas never ask. Nothing is asked in a
  dialog and nothing happens unless the user accepts.

Only the main area's frame (the lowest) shows when the pointer is near; the
others appear on request, through the island or the area's plate.

Each area has its own translated-subtitle plate. Plates can be joined and
split; a joined plate shows one line per area. Where a plate first appears is a
setting (below, above, or over its area). A plate the user dragged keeps its
place.

Every session looks for subtitles afresh. The previous session's areas, plate
places and joins are restored only when the user starts with **Use last
areas**. Home keeps one primary button; a setting, off by default and marked Beta,
chooses between finding subtitles and drawing one area first. A three-step
introduction offers it once.

## Consequences

- Starting needs no setup, and a second subtitle track is translated without
  the user doing anything.
- Recognition does more work while a session runs. The scan cadence above is
  what keeps that to a few points of CPU; it is also why a place away from the
  usual subtitle position takes one change of text, about one subtitle's
  duration, to be found.
- Every area is read on every tick, one after another, so each area beyond
  the first adds its recognition time to the others: about 0.2 s per line
  with two areas.
- Other changing text in the source language, such as a chat window, can be
  taken for a subtitle. The user removes it with one click and it stays away;
  the filters cannot tell it from a subtitle by looking.
- A source language set wrongly finds nothing, where a drawn area used to send
  the text to translation regardless. The island says nothing was found and
  offers to draw an area.
- Covering the original subtitle is only possible while the overlay is hidden
  from screen capture, because a visible plate would be read instead of the
  subtitle under it.
- `translation-update` carries an area id, the overlay holds one frame and one
  plate per area, and settings gain `find_subtitles`, `auto_area_limit`, `last_areas` and the
  initial plate position. A config written by an older version loads with
  finding off and no saved areas.

## 2026-12-19 note: first hands-on test

The first hands-on test showed too many areas and too many prompts. That led
to confirmation before showing, quiet retirement of found areas, a user-set
limit that defaults to 2, finding off by default with a Beta label, and a
one-time tour.

## 2026-12-19 note: second hands-on test

On a real streaming page the confirmation rule hid real subtitles: both
waiting places were taken by page furniture that read slightly differently on
each scan. Found areas are now shown from the first line and sorted out by when
they go. They also resize to the text. Each global shortcut now matches one
Home button.

## Alternatives considered

- **Separate automatic and manual modes.** Two modes need a choice before the
  first translation and strand the user in whichever one is wrong for the
  current video. One session in which found and drawn areas coexist needs no
  choice.
- **Reading the whole screen at the subtitle cadence.** Simplest, and several
  times the recognition cost for text that is almost never a subtitle.
- **Detecting subtitles from pixels alone** (contrast bands, edge density)
  without reading them. Cheap, but it cannot tell a subtitle from a title bar,
  and the recognizer is already loaded.
- **Asking the translation model whether text is a subtitle.** Slower than the
  scan it would gate, and it competes with translation for the same model.
- **Restoring the last areas on every start.** Right for a series watched in
  one player, wrong the moment the window moves; a stale area silently reading
  the wrong place is worse than a second spent finding it again.

## Verification and follow-up

- Rust unit tests cover the area set, the scout's proposals and rejections,
  the scan cadence and the lane's retirement rules; frontend unit and browser tests
  cover placement, joining, splitting, drawing and the island's suggestions.
- The measurements above came from scripted sessions against the development
  build on Windows x64. Windows ARM64 runs the same code with the Windows
  recognizer and is covered by the unit tests and the ARM64 CI build.
- The cadence and thresholds are constants beside the code that uses them
  (`capture_scan.rs`, `capture_lane/settle.rs`, `capture_areas.rs`, `ocr/scout.rs`).
