//! The areas Meowcal adds, resizes and removes on its own.

use super::{
    overlap, sized, AreaId, AreaOrigin, AreaSet, CROWDING, GLIMPSES, GROW_STEP, MAX_AREAS,
    PENDING_SLOTS, SAME_SPOT,
};
use crate::config::CaptureRegion;
use std::time::Instant;

impl AreaSet {
    /// Add an area Meowcal found, unless the user's choices or the limits say
    /// no. Text that was seen to change is a subtitle and is shown at once;
    /// anything else waits, read but unshown, until it changes.
    pub fn offer_found(
        &mut self,
        region: CaptureRegion,
        lively: bool,
        now: Instant,
    ) -> Option<AreaId> {
        if !self.auto_find
            || !sized(region)
            || self.areas.len() >= MAX_AREAS
            || self.is_dismissed(region, now)
            || self
                .areas
                .iter()
                .any(|area| overlap(area.region, region) >= CROWDING)
        {
            return None;
        }
        let shown = lively && self.found(false) < self.found_limit;
        if !shown && self.found(true) >= PENDING_SLOTS {
            return None;
        }
        let id = self.push(region, AreaOrigin::Found);
        if shown {
            self.areas.last_mut()?.pending = false;
        }
        Some(id)
    }

    /// Whether every place a session has is taken, so that no new spot can
    /// even be tried.
    pub fn is_full(&self) -> bool {
        self.areas.len() >= MAX_AREAS
    }

    fn found(&self, pending: bool) -> usize {
        self.areas
            .iter()
            .filter(|area| area.origin == AreaOrigin::Found && area.pending == pending)
            .count()
    }

    /// The pending area at a place whose text was seen to change.
    pub fn pending_at(&self, region: CaptureRegion) -> Option<AreaId> {
        self.areas
            .iter()
            .find(|area| area.pending && overlap(area.region, region) >= CROWDING)
            .map(|area| area.id)
    }

    /// Show a pending area: its text changed, so it is a subtitle. When every
    /// place for a found area is taken it stays unshown and is read on.
    pub fn confirm(&mut self, id: AreaId) -> bool {
        let room = self.found(false) < self.found_limit;
        match self.area_mut(id) {
            Ok(area) if area.pending && room => {
                area.pending = false;
                self.revision += 1;
                true
            }
            _ => false,
        }
    }

    /// The line read here before a found area was taken away. Text that
    /// shows here again and reads differently is a subtitle that comes and
    /// goes.
    pub fn glimpse(&self, region: CaptureRegion) -> Option<&str> {
        self.glimpses
            .iter()
            .find(|(spot, _)| overlap(*spot, region) >= SAME_SPOT)
            .map(|(_, line)| line.as_str())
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

    /// Take away a found area that fell silent or whose text never changed;
    /// a drawn area stays. `line` is the last line it read and is remembered
    /// with the spot. An area that read nothing was a wrong guess, and the
    /// spot is not found again in this session.
    pub fn retire_found(&mut self, id: AreaId, line: Option<String>, now: Instant) -> bool {
        match self.index(id) {
            Ok(index) if self.areas[index].origin == AreaOrigin::Found => {
                let region = self.areas.remove(index).region;
                match line {
                    Some(line) => {
                        self.glimpses
                            .retain(|(spot, _)| overlap(*spot, region) < SAME_SPOT);
                        if self.glimpses.len() >= GLIMPSES {
                            self.glimpses.remove(0);
                        }
                        self.glimpses.push((region, line));
                    }
                    None => self.ignore_spot(region, now),
                }
                self.drop_unused_pins();
                self.revision += 1;
                true
            }
            _ => false,
        }
    }
}
