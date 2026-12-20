use super::*;

fn frame(width: u32, height: u32) -> CaptureResult {
    let data = (0..width * height)
        .flat_map(|pixel| [(pixel % width) as u8, (pixel / width) as u8, 0, 255])
        .collect();
    CaptureResult::new(data, width, height)
}

#[test]
fn a_crop_takes_its_pixels_from_the_right_place_in_the_frame() {
    let cut = crop(&frame(8, 6), (100, 50), CaptureRegion::new(102, 51, 3, 2)).unwrap();
    assert_eq!((cut.width, cut.height), (3, 2));
    assert!(cut.is_valid());
    // Blue carries the source column, green the source row.
    assert_eq!(&cut.data[..4], &[2, 1, 0, 255]);
    assert_eq!(&cut.data[cut.data.len() - 4..], &[4, 2, 0, 255]);
}

#[test]
fn a_crop_outside_the_frame_is_refused() {
    let source = frame(8, 6);
    for region in [
        CaptureRegion::new(99, 50, 3, 2),
        CaptureRegion::new(106, 50, 3, 2),
        CaptureRegion::new(100, 55, 3, 2),
        CaptureRegion::new(100, 50, 0, 2),
    ] {
        assert!(crop(&source, (100, 50), region).is_none());
    }
}

#[test]
fn the_union_holds_every_region() {
    assert_eq!(
        union([
            CaptureRegion::new(100, 900, 800, 100),
            CaptureRegion::new(300, 40, 1000, 120),
        ]),
        Some(CaptureRegion::new(100, 40, 1200, 960))
    );
    assert_eq!(union([]), None);
}

#[test]
fn a_scan_shrinks_a_large_screen_and_leaves_a_small_one_alone() {
    // 4K at 200 %: 1920 logical pixels wide.
    assert_eq!(scan_size(3840, 2160, 1920, false), (1536, 864));
    // A wide logical desktop stops at the upper limit.
    assert_eq!(scan_size(3440, 1440, 3440, false), (1600, 670));
    // A small screen is read as it is.
    assert_eq!(scan_size(1280, 720, 1280, false), (1024, 576));
    assert_eq!(scan_size(1000, 600, 1000, false), (1000, 600));
    // With an area already found, a scan watches at the lower limit.
    assert_eq!(scan_size(3840, 2160, 1920, true), (1024, 576));
    assert_eq!(scan_size(1000, 600, 1000, true), (1000, 600));
}

#[test]
fn text_on_meowcals_own_surfaces_is_not_scanned() {
    let island = CaptureRegion::new(700, 880, 420, 46);
    let line = |x: f32, y: f32| ScoutLine {
        text: "English to Chinese".into(),
        x,
        y,
        width: 200.0,
        height: 24.0,
    };
    assert!(covers(&island, &line(760.0, 890.0)));
    assert!(!covers(&island, &line(760.0, 960.0)));
    assert!(!covers(&island, &line(1200.0, 890.0)));
}

#[test]
fn scans_are_frequent_while_searching_and_rare_once_settled() {
    let monitor = CaptureMonitor {
        device_id: "display".into(),
        bounds: CaptureRegion::new(0, 0, 1920, 1080),
        scale_factor: 1.0,
    };
    let start = Instant::now();
    let mut scan = Scan::new(&monitor, "en", start);
    assert!(
        scan.due(start, Watch::Searching, true),
        "the first scan runs at once"
    );
    scan.last = Some(start);
    assert!(!scan.due(start + Duration::from_millis(500), Watch::Searching, true));
    assert!(scan.due(start + Duration::from_millis(700), Watch::Searching, true));
    // With an area, a scan is one band of five: a pass over the screen
    // takes two seconds at first and five once the session has settled.
    assert_eq!(scan.pieces, 5);
    assert!(!scan.due(start + Duration::from_millis(300), Watch::Looking, true));
    assert!(scan.due(start + Duration::from_millis(400), Watch::Looking, true));
    scan.last = Some(start + Duration::from_secs(30));
    assert!(!scan.due(start + Duration::from_millis(30_900), Watch::Looking, true));
    assert!(scan.due(start + Duration::from_secs(31), Watch::Looking, true));
    // A read still under way is never joined by another.
    let (_done, pending) = tokio::sync::oneshot::channel();
    scan.pending = Some(pending);
    assert!(!scan.due(start + Duration::from_secs(40), Watch::Looking, true));
    scan.pending = None;
    // Full and busy, a pass takes twelve seconds; with nothing it could
    // change, there is none.
    assert!(!scan.due(start + Duration::from_secs(32), Watch::Following, true));
    assert!(scan.due(
        start + Duration::from_millis(32_400),
        Watch::Following,
        true
    ));
    assert!(!scan.due(start + Duration::from_secs(600), Watch::Closed, true));
    // The first uninterrupted search eases after thirty seconds.
    let mut empty = Scan::new(&monitor, "en", start);
    empty.last = Some(start + Duration::from_secs(30));
    assert!(!empty.due(start + Duration::from_secs(31), Watch::Searching, true));
    assert!(empty.due(
        start + Duration::from_millis(31_500),
        Watch::Searching,
        true
    ));
    // A long period with only manual areas, or with finding off, ends the search.
    assert!(!empty.due(start + Duration::from_secs(600), Watch::Closed, true));
    empty.last = Some(start + Duration::from_secs(600));
    assert!(!empty.due(
        start + Duration::from_millis(600_500),
        Watch::Searching,
        true
    ));
    assert!(empty.due(
        start + Duration::from_millis(600_700),
        Watch::Searching,
        true
    ));
    empty.last = Some(start + Duration::from_secs(631));
    assert!(!empty.due(start + Duration::from_secs(632), Watch::Searching, true));
    assert!(empty.due(
        start + Duration::from_millis(632_500),
        Watch::Searching,
        true
    ));
    assert!(!empty.due(start + Duration::from_secs(700), Watch::Searching, false));
    empty.last = Some(start + Duration::from_secs(700));
    assert!(empty.due(
        start + Duration::from_millis(700_700),
        Watch::Searching,
        true
    ));
}

#[test]
fn a_translation_just_shown_is_recognised_as_meowcals_own_text() {
    let shown = Shown::default();
    shown.add("我从没说过这很容易。");
    assert!(shown.holds("我从没说过这很容易"));
    assert!(
        shown.holds("从没说过这很"),
        "a partly read plate still matches"
    );
    assert!(!shown.holds("完全不同的一句话"));
    assert!(!shown.holds("。"));
}

#[test]
fn a_band_is_cut_from_the_right_rows_and_shrunk_to_the_scan_size() {
    // Green carries the source row.
    let source = frame(8, 40);
    let cut = band(&source, (4, 20), 5, 10).unwrap();
    assert_eq!(cut.len(), 4 * 5 * 4);
    assert!((10..20).contains(&cut[1]), "{}", cut[1]);
    let same_size = band(&source, (8, 40), 5, 10).unwrap();
    assert_eq!(&same_size[..4], &[0, 5, 0, 255]);
    assert!(band(&source, (4, 0), 0, 0).is_none());
}
