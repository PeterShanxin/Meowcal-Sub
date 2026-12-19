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
        set.offer_found(bottom(), true, now),
        None,
        "auto find is off"
    );

    let mut set = finding();
    assert!(set.offer_found(bottom(), true, now).is_some());
    assert_eq!(
        set.offer_found(rect(400, 920, 600, 80), true, now),
        None,
        "a found area must not crowd an existing one"
    );
    assert!(set
        .offer_found(rect(300, 40, 1000, 120), true, now)
        .is_some());
    assert!(set
        .offer_found(rect(40, 300, 200, 300), true, now)
        .is_some());
    let over = set
        .offer_found(rect(1500, 300, 200, 300), true, now)
        .unwrap();
    assert!(
        set.snapshot().areas.iter().all(|area| area.id != over),
        "past the limit an area is read but not shown"
    );
    assert!(!set.confirm(over));
    assert!(set.add_drawn(rect(1500, 600, 200, 300)).is_ok());
}

#[test]
fn text_that_has_not_changed_waits_unshown_until_it_does() {
    let now = Instant::now();
    let mut set = finding();
    let id = set.offer_found(bottom(), false, now).unwrap();
    assert!(set.snapshot().areas.is_empty());
    assert_eq!(set.read().areas.len(), 1, "it is read all the same");
    assert_eq!(set.pending_at(rect(320, 910, 900, 100)), Some(id));
    assert!(set.confirm(id));
    assert_eq!(set.snapshot().areas[0].id, id);
    assert!(!set.confirm(id), "it is shown once");
    assert_eq!(set.pending_at(bottom()), None);
}

#[test]
fn only_a_few_areas_wait_at_once_and_a_drawn_area_takes_a_waiting_place() {
    let now = Instant::now();
    let mut set = finding();
    let spots = [
        bottom(),
        rect(300, 40, 1000, 120),
        rect(40, 300, 200, 300),
        rect(1500, 300, 200, 300),
    ];
    let waiting = spots
        .iter()
        .filter(|spot| set.offer_found(**spot, false, now).is_some())
        .count();
    assert_eq!(waiting, PENDING_SLOTS);
    for _ in 0..MAX_AREAS {
        set.add_drawn(rect(700, 500, 300, 60)).unwrap();
    }
    assert_eq!(set.snapshot().areas.len(), MAX_AREAS);
    assert_eq!(set.read().areas.len(), MAX_AREAS);
    assert_eq!(
        set.add_drawn(rect(700, 500, 300, 60)),
        Err(AreaError::Limit)
    );
}

#[test]
fn a_retired_area_leaves_its_last_line_at_the_spot() {
    let now = Instant::now();
    let mut set = finding();
    let id = set.offer_found(bottom(), false, now).unwrap();
    assert_eq!(set.glimpse(bottom()), None);
    assert!(set.retire_found(id, Some("Main menu".into()), now));
    assert_eq!(set.glimpse(rect(320, 910, 900, 100)), Some("Main menu"));
    assert_eq!(set.glimpse(rect(300, 40, 1000, 120)), None);
    // The spot may be found again: other text there is a subtitle.
    assert!(set.offer_found(bottom(), false, now).is_some());
}

#[test]
fn an_adjusted_found_area_belongs_to_the_user() {
    let mut set = finding();
    let id = set.offer_found(bottom(), true, Instant::now()).unwrap();
    assert!(set.refit_found(id, rect(280, 880, 1040, 160)));
    set.adjust(id, rect(200, 800, 900, 100)).unwrap();
    assert!(!set.refit_found(id, bottom()));
    assert!(!set.retire_found(id, Some("We still have time".into()), Instant::now()));
    assert_eq!(set.areas()[0].region, rect(200, 800, 900, 100));
    assert_eq!(set.areas()[0].origin, AreaOrigin::Drawn);
}

#[test]
fn a_deleted_spot_is_left_alone_for_a_while() {
    let start = Instant::now();
    let mut set = finding();
    let id = set.offer_found(bottom(), true, start).unwrap();
    let removal = set.remove(id, start).unwrap();
    assert!(!removal.repeated);
    assert_eq!(
        set.offer_found(bottom(), true, start + Duration::from_secs(30)),
        None
    );
    assert_eq!(
        set.offer_found(
            rect(320, 910, 900, 100),
            true,
            start + Duration::from_secs(30)
        ),
        None,
        "a slightly different rectangle is still the same spot"
    );
    assert!(set
        .offer_found(
            rect(300, 40, 1000, 120),
            true,
            start + Duration::from_secs(30)
        )
        .is_some());
    assert!(set
        .offer_found(bottom(), true, start + Duration::from_secs(61))
        .is_some());
}

#[test]
fn deleting_a_spot_that_came_back_is_a_repeat_and_waits_longer() {
    let start = Instant::now();
    let mut set = finding();
    let first = set.offer_found(bottom(), true, start).unwrap();
    set.remove(first, start).unwrap();
    let back = start + Duration::from_secs(70);
    let second = set.offer_found(bottom(), true, back).unwrap();
    let removal = set.remove(second, back + Duration::from_secs(5)).unwrap();
    assert!(removal.repeated);
    assert_eq!(removal.region, bottom());
    assert_eq!(
        set.offer_found(bottom(), true, back + Duration::from_secs(100)),
        None,
        "the second deletion doubles the wait"
    );
    assert!(set
        .offer_found(bottom(), true, back + Duration::from_secs(130))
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
        set.offer_found(bottom(), true, start + Duration::from_secs(3600)),
        None
    );
    assert!(
        set.add_drawn(bottom()).is_ok(),
        "the user may still draw there"
    );
    set.begin(&[], &[], true, 0);
    assert!(set.offer_found(bottom(), true, start).is_some());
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
fn a_wrong_guess_is_not_found_again_but_a_quiet_area_is() {
    let now = Instant::now();
    let mut set = finding();
    let quiet = set.offer_found(bottom(), true, now).unwrap();
    assert!(set.retire_found(quiet, Some("We still have time".into()), now));
    let again = set.offer_found(bottom(), true, now).unwrap();
    assert!(set.retire_found(again, None, now));
    assert_eq!(
        set.offer_found(bottom(), true, now + Duration::from_secs(3600)),
        None
    );
}

#[test]
fn an_area_whose_plate_the_user_placed_or_merged_is_kept() {
    let now = Instant::now();
    let mut set = finding();
    let low = set.offer_found(bottom(), true, now).unwrap();
    let top = set
        .offer_found(rect(300, 40, 1000, 120), true, now)
        .unwrap();
    assert!(!set.is_kept(low));
    set.pin(low, Some((1, 2))).unwrap();
    assert!(set.is_kept(low) && !set.is_kept(top));
    set.pin(low, None).unwrap();
    set.merge(top, low).unwrap();
    assert!(set.is_kept(low) && set.is_kept(top));
}

#[test]
fn a_found_area_grows_to_hold_text_read_outside_it_but_a_drawn_one_does_not() {
    let now = Instant::now();
    let mut set = finding();
    let id = set.offer_found(bottom(), true, now).unwrap();
    let wider = rect(
        bottom().x - 120,
        bottom().y,
        bottom().width + 120,
        bottom().height,
    );
    assert!(!set.grow_found(rect(
        bottom().x - 4,
        bottom().y,
        bottom().width,
        bottom().height
    )));
    assert!(set.grow_found(wider));
    assert_eq!(set.areas()[0].region, wider);
    set.adjust(id, bottom()).unwrap();
    assert!(
        !set.grow_found(wider),
        "an area the user adjusted is theirs"
    );
}
