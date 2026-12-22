//! Whether the white text in a frame can be the subtitle.
//!
//! The white-glyph mask sees nothing but white text, so a coloured subtitle
//! beside a white watermark or sign reads as that watermark alone (#254).
//! White text that cannot be the subtitle must therefore not keep the
//! configured path from reading the rest of the frame.

use super::scout::{same_text, written_in};
use super::{LineBox, OcrResult};
use std::time::{Duration, Instant};

/// How long white text may stand unchanged and still be the subtitle. Band
/// selection stops admitting a line at the same age.
const STANDING_AFTER: Duration = Duration::from_millis(super::band_cue::STATIC_MS);
/// A line missing from reads for longer than this left the screen; it was not
/// misread.
const MAX_GAP: Duration = Duration::from_secs(2);
/// How long an unseen line is remembered, so that a watermark lost over a
/// bright scene still counts as standing when it is read again.
const FORGET_AFTER: Duration = Duration::from_millis(super::band_window::WINDOW_MS);
/// Share of the lower of two lines that must overlap for both to be in one row.
const SAME_ROW: f32 = 0.3;
/// How far beside a white line, in line heights, another read of it may start.
/// The whole-frame read splits a line over a busy scene, or finds its end late.
const BESIDE: f32 = 0.5;
/// Share of a line's width that must lie over a white line it touches from
/// above or below. Windows OCR can place the same line a little higher or lower.
const SAME_COLUMNS: f32 = 0.5;

struct Seen {
    text: String,
    area: LineBox,
    last: Instant,
    on_screen: Duration,
}

/// The white lines one capture area showed lately.
#[derive(Default)]
pub struct WhiteText {
    seen: Vec<Seen>,
    last_read: Option<Instant>,
}

impl WhiteText {
    /// Take one frame's white lines and say whether any can be the subtitle:
    /// it has words in the source language's `script` and has not stood still
    /// past a subtitle's time.
    pub(super) fn may_be_subtitle(
        &mut self,
        result: &OcrResult,
        script: Option<&str>,
        now: Instant,
    ) -> bool {
        self.seen
            .retain(|line| now.saturating_duration_since(line.last) <= FORGET_AFTER);
        let previous = self.last_read.replace(now);
        if result.boxes.len() != result.lines.len() {
            return result.significant_chars() > 0;
        }
        let mut subtitle = false;
        for (text, area) in result.lines.iter().zip(&result.boxes) {
            let standing = self.on_screen(text, area, previous, now) >= STANDING_AFTER;
            subtitle |= !standing
                && text.chars().any(char::is_alphabetic)
                && script.is_none_or(|script| written_in(script, text));
        }
        subtitle
    }

    /// How long this line has been on the screen. A line the `previous` read
    /// also held stayed there in between, however far apart the reads are.
    fn on_screen(
        &mut self,
        text: &str,
        area: &LineBox,
        previous: Option<Instant>,
        now: Instant,
    ) -> Duration {
        let known = self.seen.iter_mut().find(|line| {
            let (across, down) = overlap(&line.area, area);
            across > 0.0 && down > 0.0 && same_text(&line.text, text)
        });
        let Some(line) = known else {
            self.seen.push(Seen {
                text: text.to_owned(),
                area: *area,
                last: now,
                on_screen: Duration::ZERO,
            });
            return Duration::ZERO;
        };
        let gap = now.saturating_duration_since(line.last);
        if gap <= MAX_GAP || Some(line.last) == previous {
            line.on_screen += gap;
        } else if line.on_screen < STANDING_AFTER {
            // A short line said again is a new showing of it.
            line.on_screen = Duration::ZERO;
        }
        line.last = now;
        line.on_screen
    }
}

/// The white lines, and the lines of a whole-frame read that are not those
/// same lines read again, in reading order.
pub(super) fn with_other_lines(white: OcrResult, whole: OcrResult) -> OcrResult {
    if white.boxes.len() != white.lines.len() || whole.boxes.len() != whole.lines.len() {
        return white;
    }
    let others = whole
        .lines
        .into_iter()
        .zip(whole.boxes)
        .filter(|(text, area)| {
            let mut read = white.lines.iter().zip(&white.boxes);
            !read.any(|(known, line)| same_text(known, text) || another_read(line, area))
        });
    let mut lines: Vec<(String, LineBox)> = others.collect();
    lines.extend(white.lines.into_iter().zip(white.boxes));
    lines.sort_by(|a, b| a.1.middle_y().total_cmp(&b.1.middle_y()));
    for row in lines.chunk_by_mut(|(_, above), (_, below)| same_row(above, below)) {
        row.sort_by(|a, b| a.1.x.total_cmp(&b.1.x));
    }
    let (lines, boxes) = lines.into_iter().unzip();
    OcrResult::with_boxes(lines, boxes, white.frame_width)
}

/// Whether `area` can hold another read of the white line at `line`.
fn another_read(line: &LineBox, area: &LineBox) -> bool {
    let (across, down) = overlap(line, area);
    (same_row(line, area) && across > -BESIDE * line.height)
        || (down > 0.0 && across >= SAME_COLUMNS * area.width)
}

fn same_row(a: &LineBox, b: &LineBox) -> bool {
    overlap(a, b).1 >= SAME_ROW * a.height.min(b.height)
}

/// How far two boxes overlap sideways and up and down. Negative is a gap.
fn overlap(a: &LineBox, b: &LineBox) -> (f32, f32) {
    (
        (a.x + a.width).min(b.x + b.width) - a.x.max(b.x),
        (a.y + a.height).min(b.y + b.height) - a.y.max(b.y),
    )
}

#[cfg(test)]
#[path = "white_text_tests.rs"]
mod tests;
