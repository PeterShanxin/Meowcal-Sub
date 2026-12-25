//! The subtitle areas and plate positions of the last session, kept so the
//! user can start again where they left off. A new session uses them only when
//! the user asks for it.

use crate::capture_areas::{AreasSnapshot, PlatePin};
use crate::capture_target::{CaptureMonitor, CaptureSelection};
use crate::config::{AppConfig, CaptureRegion};
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct SavedArea {
    #[serde(flatten)]
    pub region: CaptureRegion,
    pub plate: u32,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SavedAreas {
    pub monitor: CaptureMonitor,
    pub areas: Vec<SavedArea>,
    #[serde(default)]
    pub pins: Vec<PlatePin>,
}

impl SavedAreas {
    /// What the session had on screen, or `None` when it had no area to keep.
    pub fn of_session(monitor: &CaptureMonitor, snapshot: &AreasSnapshot) -> Option<Self> {
        let areas: Vec<SavedArea> = snapshot
            .areas
            .iter()
            .map(|area| SavedArea {
                region: area.region,
                plate: area.plate,
            })
            .collect();
        (!areas.is_empty()).then(|| Self {
            monitor: monitor.clone(),
            areas,
            pins: snapshot.pins.clone(),
        })
    }

    /// The areas to offer as "last areas". Settings written before a session
    /// could hold several areas kept one area and one plate position.
    pub fn of_settings(config: &AppConfig) -> Option<Self> {
        if let Some(saved) = config.last_areas.clone().filter(|s| !s.areas.is_empty()) {
            return Some(saved);
        }
        let monitor = config.last_capture_monitor.clone()?;
        let region = config.last_capture_region?;
        let pins = config
            .overlay
            .subtitle_plate
            .pin
            .iter()
            .filter(|pin| pin.monitor == monitor)
            .map(|pin| PlatePin {
                plate: 1,
                x: pin.x,
                y: pin.y,
            })
            .collect();
        Some(Self {
            monitor,
            areas: vec![SavedArea { region, plate: 1 }],
            pins,
        })
    }

    /// What a start can bring back. Settings from before 0.9.1 hold an area but
    /// not its monitor. `CaptureState::restore` finds that monitor at startup, so
    /// the restored selection supplies it.
    pub fn available(config: &AppConfig, selected: Option<CaptureSelection>) -> Option<Self> {
        Self::of_settings(config).or_else(|| {
            let CaptureSelection { region, monitor } = selected?;
            Some(Self {
                monitor,
                areas: vec![SavedArea { region, plate: 1 }],
                pins: Vec::new(),
            })
        })
    }

    pub fn restored(&self) -> Vec<(CaptureRegion, u32)> {
        self.areas
            .iter()
            .map(|area| (area.region, area.plate))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::capture_areas::AreaSet;

    fn monitor() -> CaptureMonitor {
        CaptureMonitor {
            device_id: "display-1".into(),
            bounds: CaptureRegion::new(0, 0, 1920, 1080),
            scale_factor: 1.0,
        }
    }

    #[test]
    fn a_session_round_trips_its_areas_plates_and_pins() {
        let mut set = AreaSet::default();
        set.begin(&[], &[], true, 0);
        let top = set
            .add_drawn(CaptureRegion::new(300, 40, 1000, 120))
            .unwrap();
        let low = set
            .add_drawn(CaptureRegion::new(300, 900, 1000, 120))
            .unwrap();
        set.merge(top, low).unwrap();
        set.pin(low, Some((40, 50))).unwrap();
        let saved = SavedAreas::of_session(&monitor(), &set.snapshot()).unwrap();
        let json = serde_json::to_value(&saved).unwrap();
        assert_eq!(
            json["areas"][0]["x"], 300,
            "a saved area is a flat rectangle"
        );
        let read: SavedAreas = serde_json::from_value(json).unwrap();
        assert_eq!(read, saved);

        let mut next = AreaSet::default();
        next.begin(&read.restored(), &read.pins, false, 0);
        let snapshot = next.snapshot();
        assert_eq!(snapshot.areas.len(), 2);
        assert!(snapshot.areas.iter().all(|area| area.plate == low));
        assert_eq!(snapshot.pins, saved.pins);
    }

    #[test]
    fn a_session_that_found_nothing_keeps_the_earlier_areas() {
        let mut set = AreaSet::default();
        set.begin(&[], &[], true, 0);
        assert_eq!(SavedAreas::of_session(&monitor(), &set.snapshot()), None);
    }

    #[test]
    fn settings_from_before_several_areas_offer_their_one_area_and_its_plate_position() {
        let mut config = AppConfig::default();
        assert_eq!(SavedAreas::of_settings(&config), None);
        config.last_capture_region = Some(CaptureRegion::new(200, 800, 900, 100));
        config.last_capture_monitor = Some(monitor());
        config.overlay.subtitle_plate.pin = Some(crate::overlay::settings::SubtitlePin {
            monitor: monitor(),
            x: 12,
            y: 34,
        });
        let saved = SavedAreas::of_settings(&config).unwrap();
        assert_eq!(
            saved.restored(),
            vec![(CaptureRegion::new(200, 800, 900, 100), 1)]
        );
        assert_eq!(
            saved.pins,
            vec![PlatePin {
                plate: 1,
                x: 12,
                y: 34
            }]
        );
    }

    #[test]
    fn settings_from_before_monitors_offer_the_area_startup_restored() {
        let region = CaptureRegion::new(200, 800, 900, 100);
        let config = AppConfig {
            last_capture_region: Some(region),
            last_capture_scale_factor: Some(1.0),
            ..AppConfig::default()
        };
        let mut capture = crate::capture_target::CaptureState::default();
        capture.restore(Some(region), None, Some(1.0), &[monitor()]);
        let saved = SavedAreas::available(&config, capture.selected.clone()).unwrap();
        assert_eq!(saved.monitor, monitor());
        assert_eq!(saved.restored(), vec![(region, 1)]);

        // Two screens give no evidence of which one the area was on.
        let mut other = monitor();
        other.device_id = "display-2".into();
        capture.restore(Some(region), None, Some(1.0), &[monitor(), other]);
        assert_eq!(SavedAreas::available(&config, capture.selected), None);
    }
}
