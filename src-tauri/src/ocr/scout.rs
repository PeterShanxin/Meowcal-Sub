//! Find where subtitles are on the whole screen.
//!
//! The scout reads a small copy of the full monitor every few seconds and
//! follows each block of text across scans. A block is proposed as a subtitle
//! area when it behaves like one:
//!
//! - its text is replaced by different text at the same place, or
//! - it sits where subtitles usually sit: centred, in the lower part of the
//!   screen, at a subtitle's size. This one is proposed on first sight, so the
//!   common case does not wait for the next line.
//!
//! A proposal is cheap to get wrong. Each area still passes `BandFilter` before
//! anything is translated, and the capture loop retires a found area that
//! never shows a subtitle. The scout proposes a place on every scan that still
//! supports it; `AreaSet` decides whether an area is added. The scout holds no
//! screen pixels and no history beyond the last text of each block.

use crate::config::CaptureRegion;

#[path = "scout_text.rs"]
mod text;
pub(crate) use text::written_in;
pub use text::{identity, same_text};
use text::{reads_as_words, replaced};

/// One recognised line, in logical monitor pixels.
#[derive(Clone, Debug, PartialEq)]
pub struct ScoutLine {
    pub text: String,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
}

/// A place the scout believes holds subtitles.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Candidate {
    pub track: u64,
    pub region: CaptureRegion,
    /// The text at this place has changed while the scout watched.
    pub lively: bool,
}

/// A block seen in this many scans without ever changing is page furniture.
const STATIC_AFTER_SCANS: u32 = 4;
const STATIC_AFTER_MS: u64 = 3_000;
/// A block not seen for this long is forgotten.
const FORGET_AFTER_MS: u64 = 20_000;
/// When more blocks than this change in one scan, the page scrolled or the
/// scene cut. That says nothing about any one of them.
const MASS_CHANGE: usize = 4;
/// Subtitle line height as a share of the screen height.
const LINE_HEIGHT: std::ops::RangeInclusive<f32> = 0.016..=0.10;
/// Where a subtitle's middle usually is, as a share of the screen height.
const USUAL_BAND: std::ops::RangeInclusive<f32> = 0.55..=0.97;
/// How far from the screen's centre line a centred block may sit, as a share of
/// the screen width.
const CENTRED_WITHIN: f32 = 0.07;
const USUAL_WIDTH: std::ops::RangeInclusive<f32> = 0.06..=0.88;
/// A track's rectangle never grows taller than this many of its lines.
const MAX_TRACK_LINES: f32 = 4.5;

struct Block {
    text: Vec<String>,
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
    line_height: f32,
    lines: u32,
}

impl Block {
    fn centre_x(&self) -> f32 {
        (self.left + self.right) / 2.0
    }
}

struct Track {
    id: u64,
    left: f32,
    top: f32,
    right: f32,
    bottom: f32,
    line_height: f32,
    widest: f32,
    last_text: Vec<String>,
    changes: u32,
    scans: u32,
    centred_scans: u32,
    /// The least and greatest left edge and middle a line here has had.
    lefts: (f32, f32),
    middles: (f32, f32),
    max_lines: u32,
    first_ms: u64,
    last_ms: u64,
}

impl Track {
    fn matches(&self, block: &Block, screen_width: f32) -> bool {
        let shared = self.bottom.min(block.bottom) - self.top.max(block.top);
        let smaller = (self.bottom - self.top).min(block.bottom - block.top);
        if smaller <= 0.0 || shared < 0.5 * smaller {
            return false;
        }
        let overlaps = self.right.min(block.right) > self.left.max(block.left);
        let same_axis = ((self.left + self.right) / 2.0 - block.centre_x()).abs()
            <= CENTRED_WITHIN * screen_width;
        overlaps || same_axis
    }

    fn is_static(&self) -> bool {
        self.changes == 0
            && self.scans >= STATIC_AFTER_SCANS
            && self.last_ms.saturating_sub(self.first_ms) >= STATIC_AFTER_MS
    }

    fn lively(&self) -> bool {
        self.changes > 0
    }

    fn centred(&self) -> bool {
        self.centred_scans * 2 > self.scans
    }

    /// The line the text is centred on, when its lines share a middle rather
    /// than a left edge: a video in a window is seldom in the screen's middle.
    fn own_middle(&self) -> Option<f32> {
        (self.middles.1 - self.middles.0 <= self.lefts.1 - self.lefts.0)
            .then_some((self.middles.0 + self.middles.1) / 2.0)
    }
}

pub struct Scout {
    screen: (f32, f32),
    /// The source language's writing system, when the catalog knows it.
    script: Option<String>,
    tracks: Vec<Track>,
    next_track: u64,
}

impl Scout {
    /// `screen` is the monitor's logical size.
    pub fn new(screen_width: i32, screen_height: i32) -> Self {
        Self {
            screen: (screen_width.max(1) as f32, screen_height.max(1) as f32),
            script: None,
            tracks: Vec::new(),
            next_track: 0,
        }
    }

    /// Only text written in `script` can be a subtitle. Other text on the
    /// screen, such as an application in the user's own language, is skipped.
    pub fn reading(mut self, script: Option<String>) -> Self {
        self.script = script;
        self
    }

    /// Record one scan. Returns every place that looks like a subtitle area
    /// in this scan, most convincing first.
    pub fn observe(&mut self, lines: &[ScoutLine], at_ms: u64) -> Vec<Candidate> {
        let (width, height) = self.screen;
        let blocks = blocks(lines, width, height, self.script.as_deref());
        let mut seen = vec![false; self.tracks.len()];
        let mut changed = Vec::new();
        for block in blocks {
            let found = self
                .tracks
                .iter()
                .position(|track| track.matches(&block, width));
            let index = match found {
                Some(index) => index,
                None => {
                    self.next_track += 1;
                    self.tracks.push(Track {
                        id: self.next_track,
                        left: block.left,
                        top: block.top,
                        right: block.right,
                        bottom: block.bottom,
                        line_height: block.line_height,
                        widest: 0.0,
                        last_text: Vec::new(),
                        changes: 0,
                        scans: 0,
                        centred_scans: 0,
                        lefts: (block.left, block.left),
                        middles: (block.centre_x(), block.centre_x()),
                        max_lines: 0,
                        first_ms: at_ms,
                        last_ms: at_ms,
                    });
                    seen.push(false);
                    self.tracks.len() - 1
                }
            };
            if seen[index] {
                continue;
            }
            seen[index] = true;
            let track = &mut self.tracks[index];
            if track.scans > 0 && replaced(&track.last_text, &block.text) {
                changed.push(index);
            }
            // The rectangle follows the text. A union taller than a few lines
            // means the text moved, so start again from where it is now.
            let top = track.top.min(block.top);
            let bottom = track.bottom.max(block.bottom);
            if bottom - top <= MAX_TRACK_LINES * block.line_height.max(track.line_height) {
                track.left = track.left.min(block.left);
                track.right = track.right.max(block.right);
                (track.top, track.bottom) = (top, bottom);
            } else {
                (track.left, track.right) = (block.left, block.right);
                (track.top, track.bottom) = (block.top, block.bottom);
            }
            track.last_ms = at_ms;
            track.widest = track.widest.max(block.right - block.left);
            track.line_height = if track.scans == 0 {
                block.line_height
            } else {
                (track.line_height * 3.0 + block.line_height) / 4.0
            };
            track.max_lines = track.max_lines.max(block.lines);
            track.lefts = (track.lefts.0.min(block.left), track.lefts.1.max(block.left));
            let middle = block.centre_x();
            track.middles = (track.middles.0.min(middle), track.middles.1.max(middle));
            if (block.centre_x() - width / 2.0).abs() <= CENTRED_WITHIN * width {
                track.centred_scans += 1;
            }
            track.scans += 1;
            track.last_text = block.text;
        }
        if changed.len() <= MASS_CHANGE {
            for index in changed {
                self.tracks[index].changes += 1;
            }
        }
        self.tracks
            .retain(|track| at_ms.saturating_sub(track.last_ms) < FORGET_AFTER_MS);

        let mut proposals = Vec::new();
        for track in &self.tracks {
            if track.last_ms != at_ms || track.is_static() {
                continue;
            }
            if !(track.lively() || usual_place(track, width, height)) {
                continue;
            }
            let region = area_for(track, width, height);
            proposals.push((
                (track.lively(), track.centred(), track.bottom as i32),
                Candidate {
                    track: track.id,
                    region,
                    lively: track.lively(),
                },
            ));
        }
        proposals.sort_by_key(|proposal| std::cmp::Reverse(proposal.0));
        proposals
            .into_iter()
            .map(|(_, candidate)| candidate)
            .collect()
    }
}

/// Lines that belong to one piece of text: stacked closely, of similar size,
/// and sharing a column or a centre line.
fn blocks(
    lines: &[ScoutLine],
    screen_width: f32,
    screen_height: f32,
    script: Option<&str>,
) -> Vec<Block> {
    let mut usable: Vec<&ScoutLine> = lines
        .iter()
        .filter(|line| {
            line.width > 0.0
                && LINE_HEIGHT.contains(&(line.height / screen_height))
                && reads_as_words(&line.text)
                && script.is_none_or(|script| written_in(script, &line.text))
        })
        .collect();
    usable.sort_by(|a, b| a.y.total_cmp(&b.y));
    let mut blocks: Vec<Block> = Vec::new();
    for line in usable {
        let (left, right) = (line.x, line.x + line.width);
        let joined = blocks.iter_mut().find(|block| {
            let gap = line.y - block.bottom;
            let ratio = line.height / block.line_height;
            let aligned = right.min(block.right) > left.max(block.left)
                && ((left + right) / 2.0 - block.centre_x()).abs() <= CENTRED_WITHIN * screen_width;
            gap < 0.8 * block.line_height
                && gap > -0.5 * block.line_height
                && (0.6..=1.6).contains(&ratio)
                && aligned
        });
        match joined {
            Some(block) => {
                block.text.push(line.text.trim().to_owned());
                block.left = block.left.min(left);
                block.right = block.right.max(right);
                block.bottom = block.bottom.max(line.y + line.height);
                block.line_height = block.line_height.max(line.height);
                block.lines += 1;
            }
            None => blocks.push(Block {
                text: vec![line.text.trim().to_owned()],
                left,
                top: line.y,
                right,
                bottom: line.y + line.height,
                line_height: line.height,
                lines: 1,
            }),
        }
    }
    blocks
}

fn usual_place(track: &Track, width: f32, height: f32) -> bool {
    let middle = (track.top + track.bottom) / 2.0 / height;
    track.centred()
        && track.max_lines <= 3
        && USUAL_BAND.contains(&middle)
        && USUAL_WIDTH.contains(&(track.widest / width))
        && track.line_height / height >= 0.02
}

/// The rectangle to read for a track: wide enough for a longer line than the
/// ones seen so far, and tall enough for a second line.
fn area_for(track: &Track, width: f32, height: f32) -> CaptureRegion {
    let line = track.line_height;
    let (left, right) = if track.centred() {
        let half = (track.widest * 0.5 * 1.35)
            .max((track.right - track.left) / 2.0 + line)
            .max(0.30 * width)
            .min(0.47 * width)
            .ceil();
        // Whole pixels on both sides keep the area centred.
        let middle = (width / 2.0).floor();
        (middle - half, middle + half)
    } else if let Some(middle) = track.own_middle() {
        let half = (track.widest * 0.5 * 1.35)
            .max((track.right - track.left) / 2.0 + line)
            .max(0.20 * width)
            .ceil();
        (middle - half, middle + half)
    } else {
        let left = track.left - line;
        let right = (track.right + 0.35 * track.widest).max(left + 0.4 * width);
        (left, right)
    };
    // A second line grows away from the nearer screen edge.
    let lower_half = (track.top + track.bottom) / 2.0 >= height / 2.0;
    let (above, below) = if lower_half {
        (1.25, 0.45)
    } else {
        (0.45, 1.25)
    };
    let top = track.top - above * line;
    let bottom = track.bottom + below * line;
    let left = left.max(0.0).floor();
    let top = top.max(0.0).floor();
    let right = right.min(width).ceil();
    let bottom = bottom.min(height).ceil();
    CaptureRegion::new(
        left as i32,
        top as i32,
        (right - left) as i32,
        (bottom - top) as i32,
    )
}

#[cfg(test)]
#[path = "scout_tests.rs"]
mod tests;
