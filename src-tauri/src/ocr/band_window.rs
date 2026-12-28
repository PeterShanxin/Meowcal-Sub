//! Spatial history and admission for one band; text identity belongs to `Cue`.

use super::band_cue::Cue;
use super::band_standing::Standing;
use super::band_verdict::{BandStats, Verdict};
use super::LineBox;
use std::collections::VecDeque;

pub(super) const WINDOW_MS: u64 = 90_000;
/// Brief spatial noise must not demote an established subtitle band.
const SCATTER_HOLD_MS: u64 = 2_000;
/// How far back position stability is judged. Turnover keeps the full window,
/// but position does not: stray scene text recognised on the subtitle row
/// widens a few readings, and judged over the full window those readings kept
/// real dialogue muted for up to ninety seconds after the strays stopped.
/// Text that genuinely moves still scatters within this span.
pub(super) const SCATTER_WINDOW_MS: u64 = 15_000;
/// Fewest readings scatter is judged on, reaching back past the recent span
/// when needed. Scene text that turns up only now and then would otherwise be
/// judged on one or two readings, which can never scatter.
pub(super) const SCATTER_MIN_READINGS: usize = 8;

#[derive(Debug)]
struct Observation {
    at_ms: u64,
    left: f32,
    right: f32,
    cue: u64,
    elapsed_ms: u64,
    /// The place, left and right of each line still used to locate dialogue.
    parts: Vec<(u64, f32, f32)>,
}

#[derive(Debug)]
pub(super) struct TrackedBand {
    pub(super) id: u64,
    centre_y: f32,
    last_seen_ms: u64,
    /// Standing text keeps the band alive without counting as a reading.
    last_read_ms: u64,
    present: bool,
    max_gap_ms: u64,
    window: VecDeque<Observation>,
    standing: Standing,
    pub(super) cue: Cue,
    pub(super) settled: Option<Verdict>,
    pub(super) last_raw: Option<Verdict>,
    scattered_since: Option<u64>,
    subtitle_established: bool,
}

impl TrackedBand {
    pub(super) fn new(centre_y: f32, interval_ms: u64) -> Self {
        Self {
            id: 0,
            centre_y,
            last_seen_ms: 0,
            last_read_ms: 0,
            present: false,
            max_gap_ms: interval_ms.saturating_mul(2).max(2_000),
            window: VecDeque::new(),
            standing: Standing::default(),
            cue: Cue::default(),
            settled: None,
            last_raw: None,
            scattered_since: None,
            subtitle_established: false,
        }
    }

    pub(super) fn settle(&mut self, raw: Verdict, at_ms: u64) -> Verdict {
        let content = self.cue.verdict();
        let verdict = if raw == Verdict::Scattered {
            let since = *self.scattered_since.get_or_insert(at_ms);
            if self.subtitle_established && at_ms.saturating_sub(since) < SCATTER_HOLD_MS {
                content
            } else {
                Verdict::Scattered
            }
        } else {
            self.scattered_since = None;
            // Two agreeing text observations establish a candidate, including
            // initial acquisition. Historical turnover cannot veto that cue.
            content
        };
        // Reconfirmation after a blank does not revoke an earned scatter grace.
        if verdict != Verdict::Glimpsed {
            self.subtitle_established = verdict == Verdict::Subtitle;
        }
        self.settled = Some(verdict);
        verdict
    }

    pub(super) fn centre_y(&self) -> f32 {
        self.centre_y
    }

    pub(super) fn is_stale(&self, at_ms: u64, retire_ms: u64) -> bool {
        at_ms.saturating_sub(self.last_read_ms) > retire_ms
    }

    pub(super) fn missing(&mut self) {
        self.standing.missed();
        self.without_dialogue();
    }

    fn without_dialogue(&mut self) {
        self.scattered_since = None;
        self.present = false;
        self.cue.missing();
    }

    /// Take one reading of the row and return the lines that may be dialogue,
    /// which leaves out a watermark or sign standing beside it.
    pub(super) fn read(
        &mut self,
        texts: &[String],
        boxes: &[LineBox],
        lines: &[usize],
        at_ms: u64,
    ) -> Vec<usize> {
        let text_of = |index: usize| texts.get(index).map_or("", String::as_str);
        if at_ms.saturating_sub(self.last_read_ms) > self.max_gap_ms {
            self.standing.missed();
        }
        let sighted = lines.iter().map(|index| (text_of(*index), boxes[*index]));
        let places = self.standing.observe(sighted, at_ms);
        let kept: Vec<usize> = (lines.iter().zip(&places))
            .filter(|(_, place)| !self.standing.is_standing(**place))
            .map(|(index, _)| *index)
            .collect();
        // Remove a sign from past readings too. Forgetting its place later
        // must not put it back into the position history.
        let apart = self.standing.apart_ids();
        if !apart.is_empty() {
            for reading in &mut self.window {
                reading.parts.retain(|part| !apart.contains(&part.0));
            }
        }
        let parts = (lines.iter().zip(&places))
            .filter(|(_, place)| !apart.contains(place))
            .map(|(index, place)| {
                (
                    *place,
                    boxes[*index].x,
                    boxes[*index].x + boxes[*index].width,
                )
            })
            .collect();
        let (left, right, _) = super::band_geometry::union(boxes, lines);
        if kept.is_empty() {
            self.last_read_ms = at_ms;
            self.without_dialogue();
            self.keep(at_ms, left, right, 0, parts);
            return kept;
        }
        let text: Vec<&str> = kept.iter().map(|index| text_of(*index)).collect();
        let (_, _, centre_y) = super::band_geometry::union(boxes, &kept);
        self.record(centre_y, left, right, &text.join(" "), at_ms);
        if let Some(newest) = self.window.back_mut() {
            newest.parts = parts;
        }
        kept
    }

    pub(super) fn record(&mut self, centre_y: f32, left: f32, right: f32, text: &str, at_ms: u64) {
        let gap = at_ms.saturating_sub(self.last_seen_ms);
        if gap > self.max_gap_ms {
            self.scattered_since = None;
        }
        let elapsed_ms = if self.present && gap <= self.max_gap_ms {
            gap
        } else {
            0
        };
        self.centre_y = self.centre_y * 0.9 + centre_y * 0.1;
        self.last_seen_ms = at_ms;
        self.last_read_ms = at_ms;
        self.present = true;
        self.cue.observe(text, at_ms, self.max_gap_ms);
        self.keep(at_ms, left, right, elapsed_ms, Vec::new());
    }

    fn keep(
        &mut self,
        at_ms: u64,
        left: f32,
        right: f32,
        elapsed_ms: u64,
        parts: Vec<(u64, f32, f32)>,
    ) {
        self.window.push_back(Observation {
            at_ms,
            left,
            right,
            cue: self.cue.id,
            elapsed_ms,
            parts,
        });
        while self
            .window
            .front()
            .is_some_and(|oldest| at_ms.saturating_sub(oldest.at_ms) > WINDOW_MS)
        {
            self.window.pop_front();
        }
    }

    pub(super) fn stats(&self, frame_interval_ms: u64) -> BandStats {
        let observations: Vec<&Observation> = self.window.iter().collect();
        let whole: Vec<Span> = (observations.iter())
            .map(|o| (o.at_ms, o.left, o.right))
            .collect();
        // Use whichever holds steadier, the whole row or the dialogue alone.
        let dialogue: Vec<Span> = (observations.iter())
            .filter_map(|o| {
                o.parts
                    .iter()
                    .fold(None, |span: Option<Span>, (_, left, right)| {
                        let (_, l, r) = span.unwrap_or((o.at_ms, *left, *right));
                        Some((o.at_ms, l.min(*left), r.max(*right)))
                    })
            })
            .collect();
        let mut centre_scatter = wander(&whole);
        if !dialogue.is_empty() {
            centre_scatter = centre_scatter.min(wander(&dialogue));
        }
        let cues = usize::from(observations.first().is_some_and(|o| o.cue > 0))
            + observations
                .windows(2)
                .filter(|pair| pair[1].cue > 0 && pair[0].cue != pair[1].cue)
                .count();
        BandStats {
            observations: observations.len(),
            centre_scatter,
            cues,
            on_screen_ms: observations.iter().map(|o| o.elapsed_ms).sum::<u64>()
                + frame_interval_ms,
        }
    }
}

/// When a reading was taken, and its left and right.
type Span = (u64, f32, f32);

/// How far the recent readings moved, judged on whichever of the left edge, the
/// centre and the right edge held best.
fn wander(spans: &[Span]) -> f32 {
    let newest_ms = spans.last().map_or(0, |span| span.0);
    let within_span = spans
        .iter()
        .filter(|span| newest_ms.saturating_sub(span.0) <= SCATTER_WINDOW_MS)
        .count();
    let take = within_span.max(SCATTER_MIN_READINGS);
    let recent = &spans[spans.len().saturating_sub(take)..];
    let lefts: Vec<f32> = recent.iter().map(|span| span.1).collect();
    let centres: Vec<f32> = recent.iter().map(|span| (span.1 + span.2) / 2.0).collect();
    let rights: Vec<f32> = recent.iter().map(|span| span.2).collect();
    scatter(&lefts).min(scatter(&centres)).min(scatter(&rights))
}

fn scatter(values: &[f32]) -> f32 {
    if values.len() < 2 {
        return 0.0;
    }
    let mean = values.iter().sum::<f32>() / values.len() as f32;
    (values.iter().map(|v| (v - mean).powi(2)).sum::<f32>() / values.len() as f32).sqrt()
}

#[cfg(test)]
#[path = "band_window_tests.rs"]
mod tests;
