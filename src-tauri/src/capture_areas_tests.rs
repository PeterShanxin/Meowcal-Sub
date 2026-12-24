use super::*;

fn rect(x: i32, y: i32, width: i32, height: i32) -> CaptureRegion {
    CaptureRegion::new(x, y, width, height)
}

fn finding() -> AreaSet {
    let mut set = AreaSet::default();
    set.begin(&[], &[], true, 3);
    set
}

const BOTTOM: (i32, i32, i32, i32) = (300, 900, 1000, 120);

fn bottom() -> CaptureRegion {
    rect(BOTTOM.0, BOTTOM.1, BOTTOM.2, BOTTOM.3)
}

#[test]
fn redraw_keeps_the_id_and_releases_only_its_own_plate() {
    let mut set = AreaSet::default();
    let id = set.add_drawn(bottom()).unwrap();
    let other = set.add_drawn(rect(100, 50, 300, 60)).unwrap();
    set.pin(id, Some((20, 30))).unwrap();
    set.pin(other, Some((40, 50))).unwrap();
    let target = rect(500, 300, 500, 90);
    set.redraw(id, target).unwrap();
    let snapshot = set.snapshot();
    assert_eq!(snapshot.areas.len(), 2);
    assert_eq!(snapshot.areas[0].id, id);
    assert_eq!(snapshot.areas[0].region, target);
    assert_eq!(snapshot.pins.len(), 1);
    assert_eq!(snapshot.pins[0].plate, other);
    assert_eq!(
        snapshot.areas[0].plate_position,
        Some(crate::overlay::settings::PlatePosition::Below)
    );

    set.merge(id, other).unwrap();
    set.redraw(id, bottom()).unwrap();
    let shared = set.snapshot();
    assert_eq!(shared.pins, snapshot.pins);
    assert_eq!(shared.areas[1], snapshot.areas[1]);
    assert_ne!(shared.areas[0].plate, other);
}

#[test]
fn rejected_redraw_keeps_the_area_and_pin() {
    let mut set = finding();
    let id = set.add_drawn(bottom()).unwrap();
    set.pin(id, Some((20, 30))).unwrap();
    assert_eq!(set.redraw(id, bottom()), Err(AreaError::Invalid));
    set.set_auto_find(false);
    let before = set.snapshot();
    assert_eq!(set.redraw(id, rect(0, 0, 5, 5)), Err(AreaError::Invalid));
    assert_eq!(set.redraw(99, bottom()), Err(AreaError::NotFound));
    assert_eq!(set.snapshot(), before);
}

#[test]
fn a_new_session_starts_without_the_previous_sessions_areas() {
    let mut set = finding();
    set.add_drawn(bottom()).unwrap();
    let before = set.revision();
    set.begin(&[], &[], true, 0);
    assert!(set.areas().is_empty());
    assert!(set.revision() > before, "the overlay must see the reset");
}

#[test]
fn a_session_keeps_a_thin_strip_the_selector_let_through() {
    let mut set = AreaSet::default();
    set.begin(&[(rect(100, 900, 600, 16), 1)], &[], false, 0);
    assert_eq!(set.areas().len(), 1);
}

#[test]
fn an_edit_keeps_the_set_with_its_session_and_a_new_session_takes_it() {
    let mut set = finding();
    let own = set.session();
    set.add_drawn(bottom()).unwrap();
    assert_eq!(set.session(), own, "a stopping session may still save it");
    set.begin(&[], &[], true, 0);
    assert_ne!(set.session(), own, "the old session must not save these");
}

#[test]
fn restored_areas_are_the_users_and_keep_their_plates_and_pins() {
    let mut set = AreaSet::default();
    set.begin(
        &[(bottom(), 7), (rect(300, 40, 1000, 120), 7)],
        &[
            PlatePin {
                plate: 7,
                x: 10,
                y: 20,
            },
            PlatePin {
                plate: 99,
                x: 0,
                y: 0,
            },
        ],
        false,
        0,
    );
    let snapshot = set.snapshot();
    assert!(snapshot
        .areas
        .iter()
        .all(|area| area.origin == AreaOrigin::Drawn && area.plate == 7));
    assert_eq!(snapshot.pins.len(), 1, "a pin without its plate is dropped");
    // A plate made later must not reuse the restored plate id.
    let added = set.add_drawn(rect(0, 0, 200, 100)).unwrap();
    assert!(set
        .areas()
        .iter()
        .any(|area| area.id == added && area.plate > 7));
}

#[test]
fn found_areas_respect_the_switch_the_limit_and_their_neighbours() {
    let now = Instant::now();
    let mut set = AreaSet::default();
    set.begin(&[], &[], false, 0);
    assert_eq!(
        set.offer_found(bottom(), "A line", true, now),
        None,
        "auto find is off"
    );

    let mut set = finding();
    assert!(set.offer_found(bottom(), "A line", true, now).is_some());
    assert_eq!(
        set.offer_found(rect(400, 920, 600, 80), "A line", true, now),
        None,
        "a found area must not crowd an existing one"
    );
    assert!(set
        .offer_found(rect(300, 40, 1000, 120), "A line", true, now)
        .is_some());
    assert!(set
        .offer_found(rect(40, 300, 200, 300), "A line", true, now)
        .is_some());
    assert_eq!(
        set.offer_found(rect(1500, 300, 200, 300), "A line", false, now),
        None,
        "past the limit nothing more is found"
    );
    assert!(
        !set.take_crowded(),
        "text that never changed asks for no room"
    );
    assert_eq!(
        set.offer_found(rect(1500, 300, 200, 300), "A line", true, now),
        None
    );
    assert!(
        set.take_crowded(),
        "a subtitle without a place asks for one"
    );
    assert!(!set.take_crowded(), "and asks once");
    assert!(set.add_drawn(rect(1500, 600, 200, 300)).is_ok());
}

#[test]
fn a_found_area_is_shown_at_once_whether_or_not_its_text_has_changed() {
    let now = Instant::now();
    let mut set = finding();
    let id = set.offer_found(bottom(), "A line", false, now).unwrap();
    assert_eq!(set.snapshot().areas[0].id, id);
}

#[test]
fn no_more_areas_than_a_session_can_read() {
    let mut set = finding();
    for _ in 0..MAX_AREAS {
        set.add_drawn(rect(700, 500, 300, 60)).unwrap();
    }
    assert_eq!(
        set.add_drawn(rect(700, 500, 300, 60)),
        Err(AreaError::Limit)
    );
}

#[test]
fn an_adjusted_found_area_belongs_to_the_user() {
    let mut set = finding();
    let id = set
        .offer_found(bottom(), "A line", true, Instant::now())
        .unwrap();
    assert!(set.refit_found(id, rect(280, 880, 1040, 160)));
    set.adjust(id, rect(200, 800, 900, 100)).unwrap();
    assert!(!set.refit_found(id, bottom()));
    assert!(!set.retire_found(id, Some("We still have time".into())));
    assert_eq!(set.areas()[0].region, rect(200, 800, 900, 100));
    assert_eq!(set.areas()[0].origin, AreaOrigin::Drawn);
}

#[test]
fn a_deleted_spot_is_left_alone_for_a_while() {
    let start = Instant::now();
    let mut set = finding();
    let id = set.offer_found(bottom(), "A line", true, start).unwrap();
    let removal = set.remove(id, start).unwrap();
    assert!(!removal.repeated);
    assert_eq!(
        set.offer_found(bottom(), "A line", true, start + Duration::from_secs(30)),
        None
    );
    assert_eq!(
        set.offer_found(
            rect(320, 910, 900, 100),
            "A line",
            true,
            start + Duration::from_secs(30)
        ),
        None,
        "a slightly different rectangle is still the same spot"
    );
    assert!(set
        .offer_found(
            rect(300, 40, 1000, 120),
            "A line",
            true,
            start + Duration::from_secs(30)
        )
        .is_some());
    assert!(set
        .offer_found(bottom(), "A line", true, start + Duration::from_secs(61))
        .is_some());
}

#[test]
fn deleting_a_spot_that_came_back_is_a_repeat_and_waits_longer() {
    let start = Instant::now();
    let mut set = finding();
    let first = set.offer_found(bottom(), "A line", true, start).unwrap();
    set.remove(first, start).unwrap();
    let back = start + Duration::from_secs(70);
    let second = set.offer_found(bottom(), "A line", true, back).unwrap();
    let removal = set.remove(second, back + Duration::from_secs(5)).unwrap();
    assert!(removal.repeated);
    assert_eq!(removal.region, bottom());
    assert_eq!(
        set.offer_found(bottom(), "A line", true, back + Duration::from_secs(100)),
        None,
        "the second deletion doubles the wait"
    );
    assert!(set
        .offer_found(bottom(), "A line", true, back + Duration::from_secs(130))
        .is_some());
}

#[test]
fn deleting_a_drawn_area_twice_is_not_a_repeat() {
    let start = Instant::now();
    let mut set = finding();
    for seconds in [0, 5] {
        let id = set.add_drawn(bottom()).unwrap();
        let removal = set
            .remove(id, start + Duration::from_secs(seconds))
            .unwrap();
        assert!(
            !removal.repeated,
            "only an area that came back by itself repeats"
        );
    }
}

#[test]
fn an_ignored_spot_stays_ignored_for_the_session_but_not_the_next() {
    let start = Instant::now();
    let mut set = finding();
    set.ignore_spot(bottom(), start);
    assert_eq!(
        set.offer_found(bottom(), "A line", true, start + Duration::from_secs(3600)),
        None
    );
    assert!(
        set.add_drawn(bottom()).is_ok(),
        "the user may still draw there"
    );
    set.begin(&[], &[], true, 0);
    assert!(set.offer_found(bottom(), "A line", true, start).is_some());
}

#[test]
fn merged_areas_share_a_plate_until_they_are_split() {
    let mut set = finding();
    let top = set.add_drawn(rect(300, 40, 1000, 120)).unwrap();
    let low = set.add_drawn(bottom()).unwrap();
    set.pin(top, Some((5, 6))).unwrap();
    set.pin(low, Some((7, 8))).unwrap();
    set.merge(top, low).unwrap();
    assert!(set.areas().iter().all(|area| area.plate == low));
    assert_eq!(
        set.snapshot().pins,
        vec![PlatePin {
            plate: low,
            x: 7,
            y: 8
        }],
        "the plate that was dragged away has no place of its own any more"
    );
    assert_eq!(set.merge(top, low), Err(AreaError::NotFound));

    set.split(low).unwrap();
    let plates: Vec<u32> = set.areas().iter().map(|area| area.plate).collect();
    assert_eq!(plates[0], low, "the first area keeps the plate and its pin");
    assert_ne!(plates[1], low);
    assert_eq!(set.split(low), Err(AreaError::NotFound));
}

#[test]
fn removing_the_last_area_of_a_plate_forgets_where_it_was_dragged() {
    let mut set = finding();
    let id = set.add_drawn(bottom()).unwrap();
    set.pin(id, Some((1, 2))).unwrap();
    set.remove(id, Instant::now()).unwrap();
    assert!(set.snapshot().pins.is_empty());
    assert_eq!(set.pin(id, Some((1, 2))), Err(AreaError::NotFound));
}

#[test]
fn every_change_the_overlay_must_draw_advances_the_revision() {
    let mut set = finding();
    let mut seen = set.revision();
    let mut changed = |set: &AreaSet| {
        let advanced = set.revision() > seen;
        seen = set.revision();
        advanced
    };
    let id = set.add_drawn(bottom()).unwrap();
    assert!(changed(&set));
    set.adjust(id, bottom()).unwrap();
    assert!(!changed(&set), "an unchanged rectangle is not news");
    set.adjust(id, rect(0, 0, 100, 100)).unwrap();
    assert!(changed(&set));
    set.pin(id, None).unwrap();
    assert!(changed(&set));
    set.set_auto_find(true);
    assert!(!changed(&set));
    set.set_auto_find(false);
    assert!(changed(&set));
}

#[test]
fn areas_too_small_to_hold_a_line_or_past_the_limit_are_refused() {
    let mut set = finding();
    assert_eq!(set.add_drawn(rect(0, 0, 10, 200)), Err(AreaError::Invalid));
    for index in 0..MAX_AREAS as i32 {
        set.add_drawn(rect(index * 110, 0, 100, 100)).unwrap();
    }
    assert_eq!(set.add_drawn(rect(0, 500, 100, 100)), Err(AreaError::Limit));
    assert_eq!(set.adjust(1, rect(0, 0, 100, 5)), Err(AreaError::Invalid));
    assert_eq!(set.adjust(999, bottom()), Err(AreaError::NotFound));
}

#[test]
fn overlap_is_measured_against_the_smaller_rectangle() {
    assert_eq!(overlap(rect(0, 0, 100, 100), rect(200, 0, 100, 100)), 0.0);
    assert_eq!(overlap(rect(0, 0, 100, 100), rect(0, 0, 1000, 1000)), 1.0);
    assert!((overlap(rect(0, 0, 100, 100), rect(50, 0, 100, 100)) - 0.5).abs() < 1e-9);
}

#[test]
fn a_wrong_guess_is_found_again_only_once_its_text_changes() {
    let now = Instant::now();
    let mut set = finding();
    let quiet = set.offer_found(bottom(), "A line", true, now).unwrap();
    assert!(set.retire_found(quiet, Some("We still have time".into())));
    let again = set
        .offer_found(bottom(), "Where to now?", true, now)
        .unwrap();
    // It read nothing: whatever was seen there was not a subtitle so far.
    assert!(set.retire_found(again, None));
    let later = now + Duration::from_secs(3600);
    assert_eq!(set.offer_found(bottom(), "Now showing", false, later), None);
    assert!(set
        .offer_found(bottom(), "Now showing", true, later)
        .is_some());
}

#[test]
fn an_area_whose_plate_the_user_placed_or_merged_is_kept() {
    let now = Instant::now();
    let mut set = finding();
    let low = set.offer_found(bottom(), "A line", true, now).unwrap();
    let top = set
        .offer_found(rect(300, 40, 1000, 120), "A line", true, now)
        .unwrap();
    assert!(!set.is_kept(low));
    set.pin(low, Some((1, 2))).unwrap();
    assert!(set.is_kept(low) && !set.is_kept(top));
    set.pin(low, None).unwrap();
    set.merge(top, low).unwrap();
    assert!(set.is_kept(low) && set.is_kept(top));
}
