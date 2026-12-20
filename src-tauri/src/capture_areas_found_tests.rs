use super::super::*;
use std::time::Instant;

fn rect(x: i32, y: i32, width: i32, height: i32) -> CaptureRegion {
    CaptureRegion::new(x, y, width, height)
}

fn bottom() -> CaptureRegion {
    rect(300, 900, 1000, 120)
}

fn finding() -> AreaSet {
    let mut set = AreaSet::default();
    set.begin(&[], &[], true, 3);
    set
}

#[test]
fn a_retired_area_is_found_again_only_when_its_spot_reads_something_new() {
    let now = Instant::now();
    let mut set = finding();
    let id = set
        .offer_found(bottom(), "主选三 主选四", false, now)
        .unwrap();
    assert_eq!(set.glimpse(bottom()), None);
    assert!(set.retire_found(id, Some("主选三 主选四\n主选四 备选".into())));
    assert!(set.glimpse(rect(320, 910, 900, 100)).is_some());
    assert_eq!(set.glimpse(rect(300, 40, 1000, 120)), None);
    // The same menu, read a little differently, is still the menu.
    assert_eq!(
        set.offer_found(bottom(), "主选三 主选四 备选", true, now),
        None
    );
    assert!(!set.take_crowded());
    // Other text there is a subtitle that comes and goes.
    assert!(set
        .offer_found(bottom(), "你到底去哪里了", false, now)
        .is_some());
}

#[test]
fn a_found_area_grows_at_once_and_shrinks_once_its_place_is_known() {
    let now = Instant::now();
    let mut set = finding();
    let id = set.offer_found(bottom(), "A line", true, now).unwrap();
    let wider = rect(
        bottom().x - 120,
        bottom().y,
        bottom().width + 120,
        bottom().height,
    );
    let nudged = rect(bottom().x - 4, bottom().y, bottom().width, bottom().height);
    assert!(!set.fit_found(nudged, false), "a few pixels are noise");
    assert!(set.fit_found(wider, false));
    assert_eq!(set.areas()[0].region, wider);

    // Shorter lines do not shrink it while the place is still being learnt,
    // and a little spare room is not worth a restart.
    let narrow = rect(wider.x + 300, wider.y, wider.width - 600, wider.height);
    let snug = rect(wider.x + 20, wider.y, wider.width - 40, wider.height);
    assert!(!set.fit_found(narrow, false));
    assert!(!set.fit_found(snug, true));
    assert!(set.fit_found(narrow, true));
    assert_eq!(set.areas()[0].region, narrow);

    set.adjust(id, bottom()).unwrap();
    assert!(
        !set.fit_found(wider, true),
        "an area the user adjusted is theirs"
    );
}

#[test]
fn areas_the_user_drew_count_toward_the_finding_limit() {
    let now = Instant::now();
    let drawn = [(rect(300, 40, 1000, 120), 1), (rect(40, 300, 200, 300), 2)];
    let mut set = AreaSet::default();
    set.begin(&drawn, &[], true, 2);
    assert!(set.snapshot().full);
    assert_eq!(set.offer_found(bottom(), "A line", true, now), None);
    assert!(set.take_crowded(), "the subtitle still had no place");
    set.begin(&drawn, &[], true, 3);
    assert!(!set.snapshot().full);
    assert!(set.offer_found(bottom(), "A line", true, now).is_some());
    assert!(set.snapshot().full);
}
