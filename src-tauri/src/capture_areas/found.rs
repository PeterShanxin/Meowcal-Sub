//! The areas Meowcal adds, resizes and removes on its own.

use super::{
    overlap, sized, AreaId, AreaOrigin, AreaSet, CROWDING, GROW_STEP, MAX_AREAS, MAX_FOUND,
};
use crate::config::CaptureRegion;
use std::time::Instant;

impl AreaSet {
    /// Add an area Meowcal found, unless the user's choices or the limits say no.
    pub fn offer_found(&mut self, region: CaptureRegion, now: Instant) -> Option<AreaId> {
        let found = self
            .areas
            .iter()
            .filter(|area| area.origin == AreaOrigin::Found)
            .count();
        if !self.auto_find
            || !sized(region)
            || found >= MAX_FOUND
            || self.areas.len() >= MAX_AREAS
            || self.is_dismissed(region, now)
            || self
                .areas
                .iter()
                .any(|area| overlap(area.region, region) >= CROWDING)
        {
            return None;
        }
        Some(self.push(region, AreaOrigin::Found))
    }

    /// Resize a found area that the user has not touched.
    pub fn refit_found(&mut self, id: AreaId, region: CaptureRegion) -> bool {
        if !sized(region) {
            return false;
        }
        let crowds = self
            .areas
            .iter()
            .any(|other| other.id != id && overlap(other.region, region) >= CROWDING);
        match self.area_mut(id) {
            Ok(area) if area.origin == AreaOrigin::Found && area.region != region && !crowds => {
                area.region = region;
                self.revision += 1;
                true
            }
            _ => false,
        }
    }

    /// Widen a found area to hold text that was read partly outside it. The
    /// user's areas are theirs; they are never resized.
    pub fn grow_found(&mut self, region: CaptureRegion) -> bool {
        let Some(area) = self.areas.iter().find(|area| {
            area.origin == AreaOrigin::Found && overlap(area.region, region) >= CROWDING
        }) else {
            return false;
        };
        let (id, old) = (area.id, area.region);
        let x = old.x.min(region.x);
        let y = old.y.min(region.y);
        let grown = CaptureRegion::new(
            x,
            y,
            (old.x + old.width).max(region.x + region.width) - x,
            (old.y + old.height).max(region.y + region.height) - y,
        );
        // A few pixels are reading noise, and every resize restarts the area.
        if grown.width - old.width < GROW_STEP && grown.height - old.height < GROW_STEP {
            return false;
        }
        self.refit_found(id, grown)
    }

    /// Retire a found area whose subtitles stopped. A drawn area stays. A
    /// `wrong_guess` never showed a subtitle, so the spot is not found again in
    /// this session.
    pub fn retire_found(&mut self, id: AreaId, wrong_guess: bool, now: Instant) -> bool {
        match self.index(id) {
            Ok(index) if self.areas[index].origin == AreaOrigin::Found => {
                let area = self.areas.remove(index);
                if wrong_guess {
                    self.ignore_spot(area.region, now);
                }
                self.drop_unused_pins();
                self.revision += 1;
                true
            }
            _ => false,
        }
    }
}
