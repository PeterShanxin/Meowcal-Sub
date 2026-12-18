use super::*;
use crate::capture_areas::PlatePin;
use crate::saved_areas::{SavedArea, SavedAreas};

fn monitor(id: &str) -> CaptureMonitor {
    CaptureMonitor {
        device_id: id.into(),
        bounds: CaptureRegion::new(0, 0, 2880, 1620),
        scale_factor: 1.5,
    }
}

fn drawn() -> CaptureSelection {
    CaptureSelection::new(CaptureRegion::new(300, 900, 1000, 120), monitor("a")).unwrap()
}

fn saved(on: &str) -> SavedAreas {
    SavedAreas {
        monitor: monitor(on),
        areas: vec![
            SavedArea {
                region: CaptureRegion::new(300, 40, 1000, 120),
                plate: 2,
            },
            SavedArea {
                region: CaptureRegion::new(300, 900, 1000, 120),
                plate: 2,
            },
        ],
        pins: vec![PlatePin {
            plate: 2,
            x: 40,
            y: 60,
        }],
    }
}

fn plan(
    areas: StartAreas,
    selected: Option<CaptureSelection>,
    saved: Option<SavedAreas>,
    find_subtitles: bool,
) -> Result<StartPlan, TargetError> {
    plan_start(
        areas,
        &monitor("a"),
        &[monitor("a"), monitor("b")],
        selected,
        saved,
        find_subtitles,
    )
}

#[test]
fn a_session_reads_the_whole_monitor_in_logical_pixels() {
    let plan = plan(StartAreas::Find, None, None, true).unwrap();
    assert_eq!(plan.anchor.region, CaptureRegion::new(0, 0, 1920, 1080));
    assert_eq!(plan.anchor.monitor, monitor("a"));
}

#[test]
fn finding_starts_empty_and_ignores_earlier_areas() {
    // The user asked Meowcal to find subtitles, so it looks even when the
    // setting is off, and a new session does not inherit the last one.
    let plan = plan(StartAreas::Find, Some(drawn()), Some(saved("a")), false).unwrap();
    assert!(plan.restored.is_empty() && plan.pins.is_empty());
    assert!(plan.auto_find);
}

#[test]
fn last_areas_come_back_with_their_plates_and_positions() {
    let plan = plan(StartAreas::Last, None, Some(saved("a")), true).unwrap();
    assert_eq!(plan.restored, saved("a").restored());
    assert_eq!(plan.pins, saved("a").pins);
    assert!(plan.auto_find, "Meowcal keeps looking for other areas");
    assert!(
        !super::plan_start(
            StartAreas::Last,
            &monitor("a"),
            &[monitor("a")],
            None,
            Some(saved("a")),
            false
        )
        .unwrap()
        .auto_find
    );
}

#[test]
fn last_areas_from_another_or_a_missing_display_are_refused() {
    assert_eq!(
        plan(StartAreas::Last, None, Some(saved("b")), true),
        Err(TargetError::SelectOnCurrentDisplay)
    );
    assert_eq!(
        plan(StartAreas::Last, None, Some(saved("gone")), true),
        Err(TargetError::DisplayChanged)
    );
    assert_eq!(
        plan(StartAreas::Last, None, None, true),
        Err(TargetError::SelectOnCurrentDisplay)
    );
}

#[test]
fn a_selected_area_is_the_sessions_first_area() {
    let plan = plan(StartAreas::Drawn, Some(drawn()), Some(saved("a")), false).unwrap();
    assert_eq!(plan.restored, vec![(drawn().region, 1)]);
    assert!(plan.pins.is_empty() && !plan.auto_find);
    assert_eq!(
        self::plan(StartAreas::Drawn, None, None, false),
        Err(TargetError::SelectOnCurrentDisplay)
    );
}
