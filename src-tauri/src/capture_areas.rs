//! The subtitle areas of one translation session.
//!
//! A session reads any number of areas on its one monitor. Meowcal finds some
//! of them (`Found`) and the user draws or adjusts the others (`Drawn`). The
//! user's edits win: an adjusted area is never moved or retired again, and a
//! deleted area keeps Meowcal from finding the same spot for a while.
//!
//! A found area is shown and translated at once. One that turns out not to
//! be a subtitle goes again on its own; see `capture_lane::settle`.
//!
//! Each area shows its translation on a plate. Areas that share a plate id
//! share one floating window. Coordinates are logical and monitor-local, the
//! same space as `CaptureSelection::region`.

use crate::config::CaptureRegion;
use serde::{Deserialize, Serialize};
use std::time::{Duration, Instant};

pub type AreaId = u32;

/// More areas than this cost more recognition time than one interval holds.
pub const MAX_AREAS: usize = 6;
/// Spots remembered for having shown text once.
const GLIMPSES: usize = 8;
/// Smallest side the overlay lets the user drag an area to.
/// The least growth worth restarting a found area for.
const GROW_STEP: i32 = 16;
pub const MIN_SIDE: i32 = 24;

/// How long one deletion keeps Meowcal from finding the same spot again. Each
/// repeat adds one period, up to `MAX_COOLDOWN`.
const DISMISS_COOLDOWN: Duration = Duration::from_secs(60);
const MAX_COOLDOWN: Duration = Duration::from_secs(300);
/// Two deletions of one spot inside this window count as a repeat.
const REPEAT_WINDOW: Duration = Duration::from_secs(300);
/// Share of the smaller rectangle that two rectangles must share to be one spot.
const SAME_SPOT: f64 = 0.5;
/// Share of the smaller rectangle at which a found area would crowd another.
const CROWDING: f64 = 0.25;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AreaOrigin {
    Found,
    Drawn,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Area {
    pub id: AreaId,
    #[serde(flatten)]
    pub region: CaptureRegion,
    pub origin: AreaOrigin,
    pub plate: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plate_position: Option<crate::overlay::settings::PlatePosition>,
}

/// Where the user dragged a plate, in the overlay's logical pixels.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlatePin {
    pub plate: u32,
    pub x: i32,
    pub y: i32,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AreasSnapshot {
    pub revision: u64,
    pub auto_find: bool,
    pub areas: Vec<Area>,
    pub pins: Vec<PlatePin>,
    /// The line each found area was found by.
    #[serde(skip)]
    pub found_by: Vec<(AreaId, String)>,
    /// No further area can be found: the limits are reached.
    #[serde(skip)]
    pub full: bool,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum AreaError {
    #[error("AREA_NOT_FOUND")]
    NotFound,
    #[error("AREA_LIMIT")]
    Limit,
    #[error("AREA_INVALID")]
    Invalid,
}

/// What deleting an area told us about the spot it covered.
#[derive(Debug, PartialEq, Eq)]
pub struct Removal {
    pub region: CaptureRegion,
    /// Meowcal found this spot again after the user deleted it, and the user
    /// deleted it again.
    pub repeated: bool,
}

struct Dismissal {
    region: CaptureRegion,
    at: Instant,
    times: u32,
    /// The user asked Meowcal not to look here for the rest of the session.
    ignored: bool,
}

impl Dismissal {
    fn active(&self, now: Instant) -> bool {
        self.ignored
            || now.saturating_duration_since(self.at)
                < (DISMISS_COOLDOWN * self.times.max(1)).min(MAX_COOLDOWN)
    }
}

#[derive(Default)]
pub struct AreaSet {
    areas: Vec<Area>,
    pins: Vec<PlatePin>,
    dismissed: Vec<Dismissal>,
    auto_find: bool,
    /// Meowcal finds no more areas once this many exist, drawn ones included.
    find_limit: usize,
    /// Spots a found area was taken away from, with the lines it read there.
    glimpses: Vec<(CaptureRegion, String)>,
    /// Spots where a found area read nothing. They are found again only once
    /// text is seen to change there.
    guesses: Vec<CaptureRegion>,
    /// The line each found area was found by.
    found_by: Vec<(AreaId, String)>,
    /// A subtitle was found and had no place: every found area was in use.
    crowded: bool,
    next_id: u32,
    revision: u64,
    session: u64,
}

impl AreaSet {
    /// Counts the sessions begun, so a loop can tell the set is still its own.
    pub fn session(&self) -> u64 {
        self.session
    }

    /// Start a session. `restored` are the areas of the previous session when
    /// the user chose to use them; they count as drawn, because keeping them was
    /// the user's choice.
    /// `find_limit` is how many areas, drawn ones included, end finding; `0`
    /// leaves only `MAX_AREAS`.
    pub fn begin(
        &mut self,
        restored: &[(CaptureRegion, u32)],
        pins: &[PlatePin],
        auto_find: bool,
        find_limit: u32,
    ) {
        let revision = self.revision + 1;
        *self = Self {
            revision,
            session: self.session + 1,
            auto_find,
            find_limit: match find_limit {
                0 => MAX_AREAS,
                limit => (limit as usize).min(MAX_AREAS),
            },
            ..Self::default()
        };
        for &(region, plate) in restored.iter().take(MAX_AREAS) {
            // The selector has its own, smaller minimum; what it let through
            // is an area the user chose.
            if region.width > 0 && region.height > 0 {
                self.next_id += 1;
                self.areas.push(Area {
                    id: self.next_id,
                    region,
                    origin: AreaOrigin::Drawn,
                    plate,
                    plate_position: None,
                });
            }
        }
        // Fresh plates must not collide with a restored plate id.
        self.next_id = self
            .areas
            .iter()
            .map(|area| area.plate)
            .max()
            .unwrap_or(0)
            .max(self.next_id);
        self.pins = pins
            .iter()
            .filter(|pin| self.has_plate(pin.plate))
            .copied()
            .collect();
    }

    pub fn snapshot(&self) -> AreasSnapshot {
        AreasSnapshot {
            revision: self.revision,
            auto_find: self.auto_find,
            areas: self.areas.clone(),
            pins: self.pins.clone(),
            found_by: self.found_by.clone(),
            full: self.areas.len() >= self.find_limit,
        }
    }

    pub fn revision(&self) -> u64 {
        self.revision
    }

    pub fn auto_find(&self) -> bool {
        self.auto_find
    }

    pub fn areas(&self) -> &[Area] {
        &self.areas
    }

    pub fn set_auto_find(&mut self, on: bool) {
        if self.auto_find != on {
            self.auto_find = on;
            self.revision += 1;
        }
    }

    pub fn add_drawn(&mut self, region: CaptureRegion) -> Result<AreaId, AreaError> {
        if !sized(region) {
            return Err(AreaError::Invalid);
        }
        if self.areas.len() >= MAX_AREAS {
            return Err(AreaError::Limit);
        }
        Ok(self.push(region, AreaOrigin::Drawn))
    }

    /// The user moved or resized an area. It is theirs from now on.
    pub fn adjust(&mut self, id: AreaId, region: CaptureRegion) -> Result<(), AreaError> {
        if !sized(region) {
            return Err(AreaError::Invalid);
        }
        let area = self.area_mut(id)?;
        if area.region != region || area.origin != AreaOrigin::Drawn {
            area.region = region;
            area.origin = AreaOrigin::Drawn;
            self.revision += 1;
        }
        Ok(())
    }

    pub fn remove(&mut self, id: AreaId, now: Instant) -> Result<Removal, AreaError> {
        let index = self.index(id)?;
        let area = self.areas.remove(index);
        self.drop_unused_pins();
        self.revision += 1;
        self.dismissed.retain(|d| {
            d.ignored || now.saturating_duration_since(d.at) < REPEAT_WINDOW.max(MAX_COOLDOWN)
        });
        let earlier = self.dismissed.iter_mut().find(|d| {
            overlap(d.region, area.region) >= SAME_SPOT
                && now.saturating_duration_since(d.at) < REPEAT_WINDOW
        });
        let times = match earlier {
            Some(dismissal) => {
                dismissal.times += 1;
                dismissal.at = now;
                dismissal.region = area.region;
                dismissal.times
            }
            None => {
                self.dismissed.push(Dismissal {
                    region: area.region,
                    at: now,
                    times: 1,
                    ignored: false,
                });
                1
            }
        };
        Ok(Removal {
            region: area.region,
            repeated: area.origin == AreaOrigin::Found && times >= 2,
        })
    }

    /// Stop finding subtitles at this spot until the session ends.
    pub fn ignore_spot(&mut self, region: CaptureRegion, now: Instant) {
        match self
            .dismissed
            .iter_mut()
            .find(|d| overlap(d.region, region) >= SAME_SPOT)
        {
            Some(dismissal) => dismissal.ignored = true,
            None => self.dismissed.push(Dismissal {
                region,
                at: now,
                times: 1,
                ignored: true,
            }),
        }
    }

    /// Whether the user's deletions keep Meowcal from adding an area here.
    pub fn is_dismissed(&self, region: CaptureRegion, now: Instant) -> bool {
        self.dismissed
            .iter()
            .any(|d| d.active(now) && overlap(d.region, region) >= CROWDING)
    }

    pub(super) fn push(&mut self, region: CaptureRegion, origin: AreaOrigin) -> AreaId {
        self.next_id += 1;
        self.areas.push(Area {
            id: self.next_id,
            region,
            origin,
            plate: self.next_id,
            plate_position: None,
        });
        self.revision += 1;
        self.next_id
    }

    pub(super) fn drop_unused_pins(&mut self) {
        let areas = &self.areas;
        self.pins
            .retain(|pin| areas.iter().any(|area| area.plate == pin.plate));
    }

    pub(super) fn index(&self, id: AreaId) -> Result<usize, AreaError> {
        self.areas
            .iter()
            .position(|area| area.id == id)
            .ok_or(AreaError::NotFound)
    }

    pub(super) fn area_mut(&mut self, id: AreaId) -> Result<&mut Area, AreaError> {
        self.areas
            .iter_mut()
            .find(|area| area.id == id)
            .ok_or(AreaError::NotFound)
    }
}

fn sized(region: CaptureRegion) -> bool {
    region.width >= MIN_SIDE && region.height >= MIN_SIDE
}

/// Shared area as a share of the smaller rectangle, 0.0 to 1.0.
pub fn overlap(a: CaptureRegion, b: CaptureRegion) -> f64 {
    let width = (i64::from(a.x) + i64::from(a.width)).min(i64::from(b.x) + i64::from(b.width))
        - i64::from(a.x.max(b.x));
    let height = (i64::from(a.y) + i64::from(a.height)).min(i64::from(b.y) + i64::from(b.height))
        - i64::from(a.y.max(b.y));
    let smaller =
        (i64::from(a.width) * i64::from(a.height)).min(i64::from(b.width) * i64::from(b.height));
    if width <= 0 || height <= 0 || smaller <= 0 {
        return 0.0;
    }
    (width * height) as f64 / smaller as f64
}

mod found;
mod plates;

#[cfg(test)]
#[path = "capture_areas_tests.rs"]
mod tests;
