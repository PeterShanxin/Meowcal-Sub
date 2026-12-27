//! Text that stands on a subtitle's row without being part of it.
//!
//! A watermark or a sign beside the dialogue is read together with a line, or
//! alone between two lines. Judged as part of the row it makes the row appear
//! to jump from the dialogue to the watermark and back, and its words join the
//! dialogue's. This finds such text so the row is judged on the rest.
//!
//! Standing still is not enough: a paused subtitle does that too. The evidence
//! is that different lines came and went beside the text while it stayed, and
//! none was ever read in its place. A line of dialogue fails that, because the
//! next one is drawn over the same spot.

use super::band_cue::{normalize, one_misread, LINES_OUTLASTED, STANDING_MS};
use super::band_window::{SCATTER_WINDOW_MS, WINDOW_MS};
use super::recognition_mode::MIN_SUBTITLE_LINE_HEIGHT;
use super::LineBox;

/// Fewest steady sightings in the same place that count as standing. A sighting
/// is steady when the reading before it agrees, or when the text is alone on the
/// row. Glyphs that flicker beside the dialogue are neither.
const MIN_SIGHTINGS: usize = 4;
/// Break a run of unproven text after this many missed readings.
const LEFT_AFTER_MISSES: usize = 3;
/// Fewest different lines that text smaller than the dialogue has to outlast.
const LINES_OUTLASTED_SMALL: usize = 3;

/// One recognised line: its normalised words and where they were.
#[derive(Debug, Clone, PartialEq)]
struct Line {
    text: String,
    area: LineBox,
}

#[derive(Debug)]
struct Place {
    id: u64,
    line: Line,
    last_ms: u64,
    /// When it was last read, or left out beside a larger line.
    there_ms: u64,
    /// Readings in a row that should have had it and did not.
    misses: usize,
    /// How long it was read without a break, added up.
    read_ms: u64,
    sightings: usize,
    /// Sightings with nothing else on the row.
    alone: usize,
    /// Smaller than a line beside it, so the reader leaves it out meanwhile.
    small: bool,
    /// Different lines confirmed beside this one before proof.
    beside: Vec<Line>,
    /// Confirmed dialogue after proof can rule out a move, but cannot add proof.
    dialogue: Vec<(u64, LineBox)>,
    /// How many of them came in the spot of a different one.
    outlasted: usize,
    standing: bool,
}

/// A label and the first line confirmed beside it. This position evidence
/// survives a fade, but never contributes to the time a word stood still.
#[derive(Debug)]
struct Side {
    id: u64,
    label: Line,
    beside: Option<Line>,
    last_ms: u64,
    apart: bool,
}

/// Where the text on one row has been.
#[derive(Debug, Default)]
pub(super) struct Standing {
    places: Vec<Place>,
    sides: Vec<Side>,
    previous: Vec<Line>,
    /// What the row last showed for two readings in a row.
    last_confirmed: Vec<Line>,
    next_id: u64,
}

impl Standing {
    /// Take one reading of the row. Returns the place each line was read in.
    pub(super) fn observe<'a>(
        &mut self,
        lines: impl Iterator<Item = (&'a str, LineBox)>,
        at_ms: u64,
    ) -> Vec<u64> {
        // Remember a proven sign across a fade for as long as its old
        // position can affect the recent row. Blanks do not renew the proof.
        self.places.retain(|place| {
            if place.standing && !place.small {
                at_ms.saturating_sub(place.last_ms) <= SCATTER_WINDOW_MS
            } else {
                at_ms.saturating_sub(place.there_ms) <= WINDOW_MS
            }
        });
        let lines: Vec<Line> = lines
            .map(|(text, area)| Line {
                text: normalize(text),
                area,
            })
            .collect();
        // Two agreeing readings, as for a cue: a single misread proves nothing.
        let confirmed: Vec<&Line> = lines
            .iter()
            .filter(|line| self.previous.iter().any(|before| line.repeats(before)))
            .collect();
        for place in &mut self.places {
            if place.standing && !place.small {
                place.follow(&lines, &confirmed, at_ms);
            }
            place.weigh(&confirmed);
            if lines.iter().any(|line| place.line.hidden_by(line)) {
                place.there_ms = at_ms;
            } else if !lines.iter().any(|line| line.varies(&place.line)) {
                place.misses += 1;
            }
        }
        self.forget_departed();
        if !confirmed.is_empty() {
            self.last_confirmed = confirmed.iter().map(|line| (*line).clone()).collect();
        }
        // Other words read over a place show that it was dialogue after all.
        self.places
            .retain(|place| !confirmed.iter().any(|line| line.replaces(&place.line)));
        let ids = lines
            .iter()
            .map(|line| {
                let alone = lines.len() == 1;
                self.sight(line, alone, confirmed.contains(&line), at_ms)
            })
            .collect();
        self.settle(at_ms);
        self.note_positions(&confirmed, at_ms);
        self.previous = lines;
        ids
    }

    /// The row was not read, so the next reading does not agree with the last.
    pub(super) fn missed(&mut self) {
        self.previous.clear();
        for place in &mut self.places {
            place.misses += 1;
        }
        self.forget_departed();
    }

    /// Small text is hard to read over a picture, so it is kept through misses.
    fn forget_departed(&mut self) {
        self.places
            .retain(|place| place.small || place.standing || place.misses < LEFT_AFTER_MISSES);
    }

    pub(super) fn is_standing(&self, id: u64) -> bool {
        self.places
            .iter()
            .any(|place| place.id == id && place.standing)
    }

    /// Different dialogue in the same spot can locate the row even before
    /// the label beside it earns standing proof. A changing score cannot.
    fn note_positions(&mut self, confirmed: &[&Line], at_ms: u64) {
        self.sides.retain(|side| {
            at_ms.saturating_sub(side.last_ms) <= SCATTER_WINDOW_MS
                && !confirmed.iter().any(|line| line.replaces(&side.label))
        });
        for place in &self.places {
            if place.last_ms != at_ms
                || place.sightings < MIN_SIGHTINGS
                || place.small
                || place.standing
            {
                continue;
            }
            let mut apart = false;
            for side in &mut self.sides {
                if !overlap(&side.label.area, &place.line.area)
                    && side.label.same_label(&place.line)
                    && (place.outlasted > 0
                        || side.beside.as_ref().is_some_and(|before| {
                            place.beside.iter().any(|line| line.replaces(before))
                        }))
                {
                    side.apart = true;
                    apart = true;
                }
            }
            if let Some(side) = self.sides.iter_mut().find(|s| s.id == place.id) {
                side.last_ms = at_ms;
                side.apart |= apart;
                if side.beside.is_none() {
                    side.beside = place.beside.first().cloned();
                }
                continue;
            }
            self.sides.push(Side {
                id: place.id,
                label: place.line.clone(),
                beside: place.beside.first().cloned(),
                last_ms: at_ms,
                apart,
            });
        }
    }

    pub(super) fn apart_ids(&self) -> Vec<u64> {
        self.places
            .iter()
            .filter(|p| p.standing || p.small)
            .map(|p| p.id)
            .chain(self.sides.iter().filter(|s| s.apart).map(|s| s.id))
            .collect()
    }

    fn sight(&mut self, line: &Line, alone: bool, confirmed: bool, at_ms: u64) -> u64 {
        // One differing reading of standing text is a misread of it. Repeated,
        // it may be a line that changed, so it is judged as new text.
        if let Some(index) = (self.places.iter())
            .position(|p| p.line.repeats(line))
            .or_else(|| {
                (self.places.iter()).position(|p| p.standing && !confirmed && p.line.varies(line))
            })
        {
            let place = &mut self.places[index];
            if confirmed {
                place.read_ms += at_ms.saturating_sub(place.last_ms);
            }
            place.last_ms = at_ms;
            place.there_ms = at_ms;
            place.misses = 0;
            place.sightings += usize::from(alone || confirmed);
            place.alone += usize::from(alone);
            let id = place.id;
            if place.standing && place.line.repeats(line) {
                // The text is back, so what was read in between was a misread.
                self.stand(line);
            }
            return id;
        }
        self.next_id += 1;
        let beside: Vec<Line> = (self.last_confirmed.iter())
            .filter(|other| line.hidden_by(other) && !overlap(&other.area, &line.area))
            .cloned()
            .collect();
        self.places.push(Place {
            id: self.next_id,
            line: line.clone(),
            last_ms: at_ms,
            there_ms: at_ms,
            misses: 0,
            read_ms: 0,
            sightings: usize::from(alone || confirmed),
            alone: usize::from(alone),
            small: !beside.is_empty(),
            beside,
            dialogue: Vec::new(),
            outlasted: 0,
            standing: false,
        });
        self.next_id
    }

    /// Mark what now stands, along with earlier misreads of the same text.
    fn settle(&mut self, at_ms: u64) {
        for index in 0..self.places.len() {
            let place = &self.places[index];
            // Text the size of the dialogue could be dialogue, so it has to
            // stand longer and outlast more of it.
            let proven = (place.small
                && place.alone >= MIN_SIGHTINGS
                && place.outlasted + 1 >= LINES_OUTLASTED_SMALL)
                || (place.read_ms >= STANDING_MS && place.outlasted + 1 >= LINES_OUTLASTED);
            // Read again now, after those lines went: it did outlast them.
            if place.last_ms != at_ms
                || place.standing
                || place.sightings < MIN_SIGHTINGS
                || !proven
            {
                continue;
            }
            let line = place.line.clone();
            self.stand(&line);
        }
    }

    fn stand(&mut self, line: &Line) {
        for place in &mut self.places {
            place.standing |= place.line.varies(line);
        }
    }
}

impl Place {
    /// Only transfer proof to a clear spot outside the dialogue.
    fn follow(&mut self, lines: &[Line], confirmed: &[&Line], at_ms: u64) {
        self.dialogue
            .retain(|(seen, _)| at_ms.saturating_sub(*seen) <= SCATTER_WINDOW_MS);
        let old = self.line.area;
        if lines.iter().any(|line| overlap(&line.area, &old)) {
            for line in confirmed.iter().filter(|line| !overlap(&line.area, &old)) {
                self.dialogue.push((at_ms, line.area));
            }
            return;
        }
        let known = self
            .beside
            .iter()
            .map(|line| line.area)
            .chain(self.dialogue.iter().map(|&(_, area)| area));
        if let Some(line) = lines.iter().find(|line| {
            self.line.same_label(line) && !known.clone().any(|area| overlap(&area, &line.area))
        }) {
            self.line.area = line.area;
        }
    }

    /// Take in the lines confirmed in this reading.
    fn weigh(&mut self, confirmed: &[&Line]) {
        if self.standing {
            return;
        }
        for line in confirmed {
            if overlap(&line.area, &self.line.area) || self.line.varies(line) {
                continue;
            }
            self.small |= self.line.hidden_by(line);
            let turned_over = self
                .beside
                .iter()
                .any(|other| overlap(&other.area, &line.area) && !alike(&other.text, &line.text));
            if !self.beside.iter().any(|other| other.varies(line)) {
                self.outlasted += usize::from(turned_over);
                self.beside.push((*line).clone());
            }
        }
    }
}

impl Line {
    fn same_label(&self, other: &Line) -> bool {
        let size = |a: f32, b: f32| a.min(b) >= MIN_SUBTITLE_LINE_HEIGHT * a.max(b);
        size(self.area.height, other.area.height)
            && size(self.area.width, other.area.width)
            && (self.text == other.text || one_misread(&self.text, &other.text))
    }

    fn repeats(&self, other: &Line) -> bool {
        self.text == other.text && same_place(&self.area, &other.area)
    }

    fn varies(&self, other: &Line) -> bool {
        same_place(&self.area, &other.area) && alike(&self.text, &other.text)
    }

    /// Whether the reader leaves this out while `other` shows: it drops lines
    /// much smaller than another on their row, so not reading one says nothing.
    fn hidden_by(&self, other: &Line) -> bool {
        self.area.height < MIN_SUBTITLE_LINE_HEIGHT * other.area.height
    }

    /// Different words read where `other` was.
    fn replaces(&self, other: &Line) -> bool {
        overlap(&self.area, &other.area) && !alike(&self.text, &other.text)
    }
}

/// Whether the boxes share more than touching edges.
fn overlap(a: &LineBox, b: &LineBox) -> bool {
    let across = (a.x + a.width).min(b.x + b.width) - a.x.max(b.x);
    let down = (a.y + a.height).min(b.y + b.height) - a.y.max(b.y);
    let smaller = (a.width * a.height).min(b.width * b.height);
    across > 0.0 && down > 0.0 && across * down >= 0.25 * smaller
}

/// Both ends within a line height, which absorbs a glyph read or missed.
fn same_place(a: &LineBox, b: &LineBox) -> bool {
    let slack = a.height.max(b.height);
    (a.x - b.x).abs() <= slack && (a.x + a.width - b.x - b.width).abs() <= slack
}

/// Whether at least half of the longer reading survives in the other.
pub(super) fn alike(a: &str, b: &str) -> bool {
    let (a, b): (Vec<char>, Vec<char>) = (a.chars().collect(), b.chars().collect());
    // Shared characters in order (longest common subsequence).
    let mut row = vec![0usize; b.len() + 1];
    for x in &a {
        let mut diagonal = 0;
        for (j, y) in b.iter().enumerate() {
            let above = row[j + 1];
            row[j + 1] = if x == y {
                diagonal + 1
            } else {
                above.max(row[j])
            };
            diagonal = above;
        }
    }
    2 * row[b.len()] >= a.len().max(b.len())
}
