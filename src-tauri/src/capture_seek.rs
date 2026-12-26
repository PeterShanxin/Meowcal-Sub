//! Looks for the subtitles that left the area the user drew.
//!
//! With automatic finding off the screen is not scanned. An area that has read
//! nothing new for a minute is the exception: while the film plays, the same
//! scan looks for the place where lines now follow one another. Finding it
//! changes nothing by itself. The island offers the place and the user decides.

use crate::capture_area_commands::AreaSuggestion;
use crate::capture_areas::{overlap, AreaId, AreaSet, SAME_SPOT};
use crate::capture_motion::Motion;
use crate::capture_scan::Watch;
use crate::config::CaptureRegion;
use crate::ocr::scout::{Candidate, Recent};
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// Different lines read at one place before it counts as the subtitles' own.
/// Signs and titles do not get there.
const LINES: u32 = 3;
/// A place with subtitles shows itself within this long. After that this part
/// of the film more likely has none, and the scan slows down.
const EAGER_FOR: Duration = Duration::from_secs(60);
/// One stray line in the area takes the offer away before the user can answer.
/// After this many offers of a place, no answer is an answer.
const OFFERS: usize = 3;

/// The user's only area, when it has read nothing new for a while.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Lost {
    pub id: AreaId,
    pub region: CaptureRegion,
    /// Whether the area ever had a subtitle where it is now.
    pub read: bool,
}

#[derive(Default)]
pub(crate) struct Seek {
    lost: Option<Lost>,
    /// The area the offers were made for.
    area: Option<(AreaId, CaptureRegion)>,
    /// The film is playing, so a scan can tell something.
    playing: bool,
    since: Option<Instant>,
    /// The lines each place has shown since the search began.
    places: HashMap<u64, (Recent, u32)>,
    asked: bool,
    /// The places offered since the user last moved the area. A place that the
    /// user refused is kept in `AreaSet`.
    offered: Vec<CaptureRegion>,
}

impl Seek {
    /// Follow the area: `lost` while it has nothing to read.
    pub(crate) fn follow(&mut self, lost: Option<Lost>, motion: &Motion, now: Instant) {
        if let Some(lost) = lost {
            if self.area.replace((lost.id, lost.region)) != Some((lost.id, lost.region)) {
                self.offered.clear();
            }
        }
        if self.lost != lost {
            self.places.clear();
            self.since = None;
            self.asked = false;
        }
        self.lost = lost;
        self.playing = lost.is_some() && motion.playing(now).is_some();
        if self.playing {
            self.since.get_or_insert(now);
        }
    }

    /// Whether the place it found is offered for the area as it is now.
    pub(crate) fn asked(&self) -> bool {
        self.asked
    }

    /// Whether the search waits to learn if the film plays.
    pub(crate) fn wants_motion(&self) -> bool {
        self.lost.is_some() && !self.asked
    }

    /// The pace of the scan, while there is something to look for.
    pub(crate) fn watch(&self, now: Instant) -> Option<Watch> {
        let since = self.since.filter(|_| self.playing && !self.asked)?;
        Some(if now.saturating_duration_since(since) < EAGER_FOR {
            Watch::Looking
        } else {
            Watch::Following
        })
    }

    /// Take what a scan found. Returns the place to offer, once lines have
    /// followed one another there.
    pub(crate) fn consider(
        &mut self,
        candidates: &[Candidate],
        areas: &AreaSet,
        now: Instant,
    ) -> Option<AreaSuggestion> {
        let lost = self.lost.filter(|_| !self.asked)?;
        for candidate in candidates {
            let (recent, lines) = self.places.entry(candidate.track).or_default();
            if recent.take(&candidate.text) {
                *lines += 1;
            }
            let region = candidate.region;
            if *lines < LINES
                || !(candidate.lively && candidate.subtitle_like)
                || middle_in(region, lost.region)
                || areas.is_dismissed(region, now)
                || self
                    .offered
                    .iter()
                    .filter(|earlier| overlap(**earlier, region) >= SAME_SPOT)
                    .count()
                    >= OFFERS
            {
                continue;
            }
            self.asked = true;
            self.offered.push(region);
            return Some(AreaSuggestion::MovedArea {
                id: lost.id,
                region,
                read: lost.read,
            });
        }
        None
    }
}

/// The area sees what is at `region` already, whatever it makes of it.
fn middle_in(region: CaptureRegion, area: CaptureRegion) -> bool {
    let (x, y) = (region.x + region.width / 2, region.y + region.height / 2);
    (area.x..area.x + area.width).contains(&x) && (area.y..area.y + area.height).contains(&y)
}

#[cfg(test)]
#[path = "capture_seek_tests.rs"]
mod tests;
