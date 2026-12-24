//! Which plate shows which area, and where the user put each plate.

use super::{AreaError, AreaId, AreaSet, PlatePin};

impl AreaSet {
    /// Move one drawn area and release its plate in the same snapshot.
    pub fn redraw(
        &mut self,
        id: AreaId,
        region: crate::config::CaptureRegion,
    ) -> Result<(), AreaError> {
        let index = self.index(id)?;
        let area = self.areas[index];
        if self.auto_find || area.origin != super::AreaOrigin::Drawn {
            return Err(AreaError::Invalid);
        }
        self.adjust(id, region)?;
        // A shared plate and its pin still belong to the other subtitles.
        if self
            .areas
            .iter()
            .any(|other| other.id != id && other.plate == area.plate)
        {
            self.next_id += 1;
            self.areas[index].plate = self.next_id;
        } else {
            self.pins.retain(|pin| pin.plate != area.plate);
        }
        self.areas[index].plate_position = Some(crate::overlay::settings::PlatePosition::Below);
        self.revision += 1;
        Ok(())
    }

    /// Whether the user gave this area's plate a place or merged it. Such an
    /// area is not retired behind their back.
    pub fn is_kept(&self, id: AreaId) -> bool {
        self.areas
            .iter()
            .find(|area| area.id == id)
            .is_some_and(|area| {
                self.pins.iter().any(|pin| pin.plate == area.plate)
                    || self
                        .areas
                        .iter()
                        .any(|other| other.id != id && other.plate == area.plate)
            })
    }

    /// Show every area of plate `from` on plate `into`.
    pub fn merge(&mut self, from: u32, into: u32) -> Result<(), AreaError> {
        if from == into || !self.has_plate(from) || !self.has_plate(into) {
            return Err(AreaError::NotFound);
        }
        for area in self.areas.iter_mut().filter(|area| area.plate == from) {
            area.plate = into;
        }
        self.drop_unused_pins();
        self.revision += 1;
        Ok(())
    }

    /// Give every area of a shared plate its own plate again. The first area
    /// keeps the plate, and with it the place the user dragged it to.
    pub fn split(&mut self, plate: u32) -> Result<(), AreaError> {
        let members: Vec<AreaId> = self
            .areas
            .iter()
            .filter(|area| area.plate == plate)
            .map(|area| area.id)
            .collect();
        if members.len() < 2 {
            return Err(AreaError::NotFound);
        }
        for id in &members[1..] {
            self.next_id += 1;
            let fresh = self.next_id;
            if let Ok(area) = self.area_mut(*id) {
                area.plate = fresh;
            }
        }
        self.revision += 1;
        Ok(())
    }

    pub fn pin(&mut self, plate: u32, position: Option<(i32, i32)>) -> Result<(), AreaError> {
        if !self.has_plate(plate) {
            return Err(AreaError::NotFound);
        }
        self.pins.retain(|pin| pin.plate != plate);
        if let Some((x, y)) = position {
            self.pins.push(PlatePin { plate, x, y });
        }
        self.revision += 1;
        Ok(())
    }

    pub(super) fn has_plate(&self, plate: u32) -> bool {
        self.areas.iter().any(|area| area.plate == plate)
    }
}
