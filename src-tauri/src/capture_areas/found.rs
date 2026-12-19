//! The areas Meowcal adds, resizes and removes on its own.

use super::{
    overlap, sized, AreaId, AreaOrigin, AreaSet, CROWDING, GLIMPSES, GROW_STEP, MAX_AREAS,
    SAME_SPOT,
};
use crate::config::CaptureRegion;
use crate::ocr::scout::fresh;
use std::time::Instant;

/// A found area is made smaller only when it would lose this share of a side;
/// every resize restarts the area.
const SHRINK_STEP: f64 = 0.3;

impl AreaSet {
    /// Add an area Meowcal found, unless the user's choices or the limits say
    /// no. `text` is what the place reads now: a spot an area was taken away
    /// from is found again only when it reads something new.
    pub fn offer_found(
        &mut self,
        region: CaptureRegion,
        text: &str,
        lively: bool,
        now: Instant,
    ) -> Option<AreaId> {
        if !self.auto_find
            || !sized(region)
            || self.is_dismissed(region, now)
            || self
                .areas
                .iter()
                .any(|area| overlap(area.region, region) >= CROWDING)
            || (!lively
                && self
                    .guesses
                    .iter()
                    .any(|guess| overlap(*guess, region) >= CROWDING))
            || self
                .glimpse(region)
                .is_some_and(|earlier| !fresh(earlier, text))
        {
            return None;
        }
        let found = self
            .areas
            .iter()
            .filter(|area| area.origin == AreaOrigin::Found)
            .count();
        if self.areas.len() >= MAX_AREAS || found >= self.found_limit {
            self.crowded |= lively;
            return None;
        }
        let id = self.push(region, AreaOrigin::Found);
        let areas = &self.areas;
        self.found_by
            .retain(|(id, _)| areas.iter().any(|area| area.id == *id));
        self.found_by.push((id, text.to_owned()));
        Some(id)
    }

    /// Whether a subtitle was found since the last call and had no place.
    pub fn take_crowded(&mut self) -> bool {
        std::mem::take(&mut self.crowded)
    }

    /// The lines read here before a found area was taken away.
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

    /// Fit a found area to `region`, the room the text at its place needs
    /// now. It is widened as soon as text is read partly outside it, and made
    /// smaller only once the place is `settled` and much of the area is
    /// unused. The user's areas are theirs; they are never resized.
    pub fn fit_found(&mut self, region: CaptureRegion, settled: bool) -> bool {
        let Some(area) = self.areas.iter().find(|area| {
            area.origin == AreaOrigin::Found && overlap(area.region, region) >= CROWDING
        }) else {
            return false;
        };
        let (id, old) = (area.id, area.region);
        let spare = |old: i32, new: i32| f64::from(old - new) >= SHRINK_STEP * f64::from(old);
        if settled && (spare(old.width, region.width) || spare(old.height, region.height)) {
            return self.refit_found(id, region);
        }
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
    /// a drawn area stays. `line` is what it read and is remembered with the
    /// spot. An area that read nothing was a wrong guess; its
    /// spot is found again only once text is seen to change there.
    pub fn retire_found(&mut self, id: AreaId, line: Option<String>) -> bool {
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
                    None => {
                        self.guesses
                            .retain(|guess| overlap(*guess, region) < SAME_SPOT);
                        self.guesses.truncate(GLIMPSES - 1);
                        self.guesses.push(region);
                    }
                }
                self.drop_unused_pins();
                self.revision += 1;
                true
            }
            _ => false,
        }
    }
}

#[cfg(test)]
#[path = "../capture_areas_found_tests.rs"]
mod tests;
