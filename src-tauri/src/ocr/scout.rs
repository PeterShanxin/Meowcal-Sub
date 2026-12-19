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

#[path = "scout_area.rs"]
mod area;
#[path = "scout_text.rs"]
mod text;
use area::{area_for, usual_place};
pub(crate) use text::written_in;
pub use text::{fresh, identity, same_text, Recent};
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
#[derive(Clone, Debug, PartialEq)]
pub struct Candidate {
    pub track: u64,
    pub region: CaptureRegion,
    /// The text at this place has changed while the scout watched.
    pub lively: bool,
    /// The place has been watched long enough to know how much room its
    /// lines need.
    pub settled: bool,
    /// What it reads now.
    pub text: String,
}

/// A block seen in this many scans without ever changing is page furniture.
const STATIC_AFTER_SCANS: u32 = 4;
const STATIC_AFTER_MS: u64 = 3_000;
/// A block not seen for this long is forgotten.
const FORGET_AFTER_MS: u64 = 20_000;
/// When more blocks than this change in one scan, the page scrolled or the
/// scene cut. That says nothing about any one of them.
const MASS_CHANGE: usize = 4;
/// Subtitle line height as a share of the screen height. A subtitle drawn
/// over a title in the picture reads as one tall line.
const LINE_HEIGHT: std::ops::RangeInclusive<f32> = 0.016..=0.14;
/// Where a subtitle's middle usually is, as a share of the screen height.
const USUAL_BAND: std::ops::RangeInclusive<f32> = 0.55..=0.97;
/// How far from the screen's centre line a centred block may sit, as a share of
/// the screen width.
const CENTRED_WITHIN: f32 = 0.07;
/// The widest a subtitle is, as a share of the screen width.
const USUAL_WIDTH: f32 = 0.88;
/// The shortest subtitle is a word or a name: this many times as wide as tall.
const SHORTEST: f32 = 1.2;
/// Text that changed this often is a subtitle wherever and however it is set.
const SURE_CHANGES: u32 = 3;
/// A track's rectangle holds the lines of this long. Older, longer lines no
/// longer keep it wide.
const RECENT_MS: u64 = 40_000;
/// Watched this long, through this many lines, a track's size is known.
const SETTLED_MS: u64 = 30_000;
const SETTLED_CHANGES: u32 = 3;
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
    recent: Recent,
    /// When each recent line was seen, and its left, right, top and bottom.
    spans: std::collections::VecDeque<(u64, [f32; 4])>,
    changes: u32,
    scans: u32,
    centred_scans: u32,
    /// The least and greatest left edge and middle a line here has had.
    lefts: (f32, f32),
    middles: (f32, f32),
    widths: (f32, f32),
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

    /// The rectangle follows the recent text. A union taller than a few lines
    /// means the text moved, so start again from where it is now.
    fn follow(&mut self, block: &Block, at_ms: u64) {
        let span = [block.left, block.right, block.top, block.bottom];
        self.spans.push_back((at_ms, span));
        while self
            .spans
            .front()
            .is_some_and(|(seen, _)| at_ms.saturating_sub(*seen) > RECENT_MS)
        {
            self.spans.pop_front();
        }
        let union = |spans: &std::collections::VecDeque<(u64, [f32; 4])>| {
            spans.iter().fold(span, |all, (_, one)| {
                [
                    all[0].min(one[0]),
                    all[1].max(one[1]),
                    all[2].min(one[2]),
                    all[3].max(one[3]),
                ]
            })
        };
        let mut all = union(&self.spans);
        if all[3] - all[2] > MAX_TRACK_LINES * block.line_height.max(self.line_height) {
            self.spans.clear();
            self.spans.push_back((at_ms, span));
            all = span;
        }
        [self.left, self.right, self.top, self.bottom] = all;
        self.widest = self
            .spans
            .iter()
            .map(|(_, one)| one[1] - one[0])
            .fold(0.0, f32::max);
    }

    fn settled(&self) -> bool {
        self.changes >= SETTLED_CHANGES && self.last_ms.saturating_sub(self.first_ms) >= SETTLED_MS
    }

    /// Whether the text here changes the way a subtitle does: one line
    /// replaces another of a different length around the same middle, or,
    /// after one more line, from the same left edge. A menu or a grid read a
    /// little differently each time does neither, and has to change more
    /// often than its few readings allow.
    fn lively(&self) -> bool {
        let spread = |range: (f32, f32)| range.1 - range.0;
        let kept = |range| spread(range) <= 0.75 * self.line_height;
        let resized = spread(self.widths) >= self.line_height;
        let needed = match (resized, kept(self.middles), kept(self.lefts)) {
            (true, true, _) => 1,
            (true, _, true) => 2,
            _ => SURE_CHANGES,
        };
        self.changes >= needed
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
                        recent: Recent::default(),
                        spans: Default::default(),
                        changes: 0,
                        scans: 0,
                        centred_scans: 0,
                        lefts: (block.left, block.left),
                        middles: (block.centre_x(), block.centre_x()),
                        widths: (block.right - block.left, block.right - block.left),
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
            // Text that only flickers between a few readings did not change.
            let new = track.recent.take(&block.text.join(" "));
            if track.scans > 0 && new && replaced(&track.last_text, &block.text) {
                changed.push(index);
            }
            track.follow(&block, at_ms);
            track.last_ms = at_ms;
            track.line_height = if track.scans == 0 {
                block.line_height
            } else {
                (track.line_height * 3.0 + block.line_height) / 4.0
            };
            track.max_lines = track.max_lines.max(block.lines);
            track.lefts = (track.lefts.0.min(block.left), track.lefts.1.max(block.left));
            let wide = block.right - block.left;
            track.widths = (track.widths.0.min(wide), track.widths.1.max(wide));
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
                    settled: track.settled(),
                    text: track.last_text.join(" "),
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

#[cfg(test)]
#[path = "scout_tests.rs"]
mod tests;
