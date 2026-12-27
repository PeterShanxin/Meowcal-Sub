// =============================================================================
// BAND_TRACKER.RS - grouping recognised lines into bands and remembering them
// =============================================================================
// `band_verdict` decides what a band is from its recent history. This is what
// assembles that history: which lines belong to the same horizontal band, what
// each frame contributed, and when to forget it again.
//
// What a band remembers, and why its evidence expires, is in `band_window`.
// How a frame's rectangles become one band's position is in `band_geometry`.
// =============================================================================

use super::band_verdict::{classify, Verdict};
use super::band_window::{TrackedBand, WINDOW_MS};
use super::banding::{BandDecision, BandGroup, Banding, DroppedBand};
use super::LineBox;

/// How long a band survives without being seen before it is forgotten.
///
/// Matches the window: once every observation has expired there is nothing left
/// to judge it on, so keeping the band would only preserve a stale verdict.
const RETIRE_MS: u64 = WINDOW_MS;

/// Remembers what each horizontal band has been doing.
///
/// `at_ms` is supplied by the caller rather than read from a clock here, so the
/// tests can drive a session in milliseconds instead of sleeping through one.
#[derive(Debug)]
pub struct BandTracker {
    region_width: f32,
    frame_interval_ms: u64,
    bands: Vec<TrackedBand>,
    next_id: u64,
}

impl BandTracker {
    pub fn new(region_width: f32, frame_interval_ms: u64) -> Self {
        Self {
            region_width,
            frame_interval_ms: frame_interval_ms.max(1),
            bands: Vec::new(),
            next_id: 0,
        }
    }

    /// Take one frame's recognition and say which lines to translate.
    ///
    /// A line with no usable geometry - `line_geometry` emits a zero rectangle
    /// when Windows will not say where a line was - is always included and never
    /// assigned to a band. Guessing a band for it would corrupt that band's
    /// history, and dropping it would lose a subtitle for a reason the user
    /// cannot see.
    pub fn observe(&mut self, texts: &[String], boxes: &[LineBox], at_ms: u64) -> Banding {
        self.retire(at_ms);

        let tolerance = super::band_geometry::tolerance(boxes);
        let mut per_band: Vec<(usize, Vec<usize>)> = Vec::new();
        let mut ungrouped: Vec<usize> = Vec::new();

        for (index, area) in boxes.iter().enumerate() {
            if area.height <= 0.0 || area.width <= 0.0 {
                ungrouped.push(index);
                continue;
            }
            let band = self.band_for(area.middle_y(), tolerance);
            match per_band.iter_mut().find(|(id, _)| *id == band) {
                Some((_, lines)) => lines.push(index),
                None => per_band.push((band, vec![index])),
            }
        }

        let mut banding = Banding::default();
        let mut staying: Vec<(usize, BandGroup)> = Vec::new();
        let mut confirmed: Vec<(usize, String)> = Vec::new();
        for (id, tracked) in self.bands.iter_mut().enumerate() {
            if !per_band.iter().any(|(band, _)| *band == id) {
                tracked.missing();
            }
        }
        for (band, lines) in per_band {
            let (interval, width) = (self.frame_interval_ms, self.region_width);
            let tracked = &mut self.bands[band];
            let read = lines;
            let lines = tracked.read(texts, boxes, &read, at_ms, width);
            if lines.len() < read.len() {
                banding.dropped.push(DroppedBand {
                    centre_y: tracked.centre_y(),
                    lines: read.len() - lines.len(),
                    verdict: Verdict::Static,
                });
                let standing = read.into_iter().filter(|index| !lines.contains(index));
                banding.standing.extend(standing);
            }
            if lines.is_empty() {
                banding.decisions.push(BandDecision {
                    band_id: tracked.id,
                    cue_id: tracked.cue.id,
                    raw: Verdict::Static,
                    settled: Verdict::Static,
                    cue_changed: false,
                    recovered: false,
                    changed: false,
                });
                continue;
            }
            let raw = classify(&tracked.stats(interval), width);
            let previous = tracked.settled;
            let previous_raw = tracked.last_raw;
            let verdict = tracked.settle(raw, at_ms);
            tracked.last_raw = Some(raw);
            banding.decisions.push(BandDecision {
                band_id: tracked.id,
                cue_id: tracked.cue.id,
                raw,
                settled: verdict,
                cue_changed: tracked.cue.changed,
                recovered: previous.is_some_and(|v| !v.is_included()) && verdict.is_included(),
                changed: previous != Some(verdict)
                    || previous_raw != Some(raw)
                    || tracked.cue.changed,
            });
            let tracked = &self.bands[band];
            if tracked.cue.changed {
                confirmed.push((band, tracked.cue.text().to_owned()));
            }
            let standing = verdict == Verdict::Static && tracked.cue.is_standing();
            if standing {
                banding.standing.extend(&lines);
            }
            if verdict == Verdict::Static && !standing {
                let group = BandGroup {
                    centre_y: tracked.centre_y(),
                    lines,
                };
                staying.push((band, group));
            } else if verdict.is_included() {
                banding.included.push(BandGroup {
                    centre_y: tracked.centre_y(),
                    lines,
                });
            } else {
                banding.dropped.push(DroppedBand {
                    centre_y: tracked.centre_y(),
                    lines: lines.len(),
                    verdict,
                });
            }
        }

        for (from, line) in &confirmed {
            for (band, tracked) in self.bands.iter_mut().enumerate() {
                if band != *from {
                    tracked.cue.outlast(line);
                }
            }
        }
        // A line that stays long is still dialogue. Once another row changes
        // beside it, what the area says is both. Until then it is on its plate
        // already, and reading it again would add nothing.
        let joined = !banding.included.is_empty()
            || (staying.iter()).any(|(band, _)| self.bands[*band].cue.joined);
        for (band, group) in staying {
            if joined {
                self.bands[band].cue.joined = true;
                banding.included.push(group);
            } else {
                banding.dropped.push(DroppedBand {
                    centre_y: group.centre_y,
                    lines: group.lines.len(),
                    verdict: Verdict::Static,
                });
                banding.staying.push(group);
            }
        }

        if !ungrouped.is_empty() {
            banding.included.push(BandGroup {
                centre_y: f32::NAN,
                lines: ungrouped,
            });
        }
        banding
            .included
            .sort_by(|a, b| a.centre_y.total_cmp(&b.centre_y));
        banding
            .staying
            .sort_by(|a, b| a.centre_y.total_cmp(&b.centre_y));
        banding
    }

    /// The frame width these bands were measured against. A change means the
    /// region was reselected and the remembered heights no longer refer to
    /// anything.
    pub fn region_width(&self) -> f32 {
        self.region_width
    }

    /// What this tracker currently believes about each band.
    ///
    /// Only the tests and `band_replay` ask - the pipeline acts on the verdict
    /// it is handed per frame rather than interrogating the tracker - so this
    /// is not compiled into the app.
    #[cfg(test)]
    pub fn verdicts(&self) -> Vec<(f32, Verdict)> {
        self.bands
            .iter()
            .map(|band| (band.centre_y(), band.settled.unwrap_or(Verdict::Glimpsed)))
            .collect()
    }

    fn band_for(&mut self, centre_y: f32, tolerance: f32) -> usize {
        let nearest = self
            .bands
            .iter()
            .enumerate()
            .map(|(index, band)| (index, (band.centre_y() - centre_y).abs()))
            .filter(|(_, distance)| *distance <= tolerance)
            .min_by(|a, b| a.1.total_cmp(&b.1));

        match nearest {
            Some((index, _)) => index,
            None => {
                let mut band = TrackedBand::new(centre_y, self.frame_interval_ms);
                band.id = self.next_id;
                self.next_id += 1;
                self.bands.push(band);
                self.bands.len() - 1
            }
        }
    }

    fn retire(&mut self, at_ms: u64) {
        self.bands.retain(|band| !band.is_stale(at_ms, RETIRE_MS));
    }
}

#[cfg(test)]
#[path = "band_tracker_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "band_cue_tests.rs"]
mod cue_tests;

#[cfg(test)]
#[path = "band_standing_tests.rs"]
mod standing_tests;
