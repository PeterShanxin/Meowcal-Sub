use super::*;

#[test]
fn directx_needs_a_saved_opt_in_and_a_matching_current_layout() {
    let mut config = TranslationConfig::default();
    assert!(!config.ocr.gpu_detection);
    config.ocr = serde_json::from_str(r#"{"engine":"ppOcrV6"}"#).unwrap();
    let mut upgraded = CaptureOcr::new(&config);
    upgraded.set_directx_layout(true);
    assert!(!upgraded.mode.directx_layout);

    config.ocr.gpu_detection = true;
    let saved = serde_json::to_string(&config).unwrap();
    let mut restored: TranslationConfig = serde_json::from_str(&saved).unwrap();
    assert!(!restored.local_engine.cpu_only);
    let mut reader = CaptureOcr::new(&restored);
    assert!(!reader.mode.directx_layout);
    for supported in [true, false, true] {
        reader.set_directx_layout(supported);
        assert_eq!(reader.mode.directx_layout, supported);
    }
    restored.local_engine.cpu_only = true;
    let mut forced = CaptureOcr::new(&restored);
    forced.set_directx_layout(true);
    assert!(!forced.mode.directx_layout);
}

const WORKER: (u32, u8) = (31, 2);

#[cfg(target_arch = "x86_64")]
#[test]
fn detection_identity_follows_the_area_session_language_and_reader() {
    let mut first = CaptureOcr::new(&TranslationConfig::default());
    let mut second = CaptureOcr::new(&TranslationConfig::default());
    let now = Instant::now();
    insert(&mut first, &strip(1), now, "one");
    insert(&mut second, &strip(1), now, "two");
    let id = first.mode.subtitle_area.unwrap();
    assert_ne!(Some(id), second.mode.subtitle_area);
    insert(&mut first, &strip(2), now, "one");
    assert_eq!(first.mode.subtitle_area, Some(id));
    assert_eq!(first.mode.reading("ja").subtitle_area, None);
    first.reset();
    insert(&mut first, &strip(1), now, "moved");
    let moved = first.mode.subtitle_area.unwrap();
    assert_ne!(moved, id);
    first.lookup(Some((32, 2)), &strip(1), now);
    assert_ne!(first.mode.subtitle_area, Some(moved));
    first.lookup(None, &strip(1), now);
    assert_eq!(first.mode.subtitle_area, None);
}

fn strip(value: u8) -> CaptureResult {
    CaptureResult::new(vec![value; 8], 2, 1)
}

fn insert(reader: &mut CaptureOcr, frame: &CaptureResult, at: Instant, line: &str) {
    assert!(reader.lookup(Some(WORKER), frame, at).is_none());
    let result = if line.is_empty() {
        OcrResult::empty()
    } else {
        OcrResult::new(vec![line.to_owned()])
    };
    reader.remember(WORKER, frame, at, &result);
}

#[test]
fn non_adjacent_repeats_keep_their_own_expiry_and_result() {
    let mut reader = CaptureOcr::new(&TranslationConfig::default());
    let now = Instant::now();
    let at = |ms| now + Duration::from_millis(ms);
    let mut a = strip(0);
    let b = strip(1);
    insert(&mut reader, &a, now, "A");
    insert(&mut reader, &b, at(250), "");
    a.data[7] = 1;
    assert!(reader.lookup(Some(WORKER), &a, at(500)).is_none());
    a.data[7] = 0;
    assert_eq!(reader.lookup(Some(WORKER), &a, at(999)).unwrap().text, "A");
    assert!(reader.lookup(Some(WORKER), &a, at(1000)).is_none());
    assert!(reader
        .lookup(Some(WORKER), &b, at(1249))
        .unwrap()
        .is_empty());
    assert!(reader.lookup(Some(WORKER), &b, at(1250)).is_none());
}

#[test]
fn changed_reader_threads_shape_or_session_invalidates_both_readings() {
    let mut reader = CaptureOcr::new(&TranslationConfig::default());
    let now = Instant::now();
    for (worker, frame) in [
        (Some((32, 2)), strip(0)),
        (Some((31, 4)), strip(0)),
        (None, strip(0)),
        (Some(WORKER), CaptureResult::new(vec![0; 8], 1, 2)),
    ] {
        insert(&mut reader, &strip(0), now, "A");
        insert(&mut reader, &strip(1), now, "B");
        assert!(reader.lookup(worker, &frame, now).is_none());
        assert!(reader.recent.is_empty());
    }
    insert(&mut reader, &strip(0), now, "A");
    insert(&mut reader, &strip(1), now, "B");
    reader.reset();
    assert!(reader.recent.is_empty());
}

#[test]
fn evict_oldest_first_and_share_the_two_mib_pixel_budget() {
    let mut reader = CaptureOcr::new(&TranslationConfig::default());
    let now = Instant::now();
    for (height, retained) in [(256, 2), (257, 1), (512, 1)] {
        let frame = |value| CaptureResult::new(vec![value; 4096 * height], 1024, height as u32);
        for value in 0..3 {
            insert(&mut reader, &frame(value), now, "subtitle");
            assert!(reader.recent.iter().map(|r| r.pixels.len()).sum::<usize>() <= PIXEL_BUDGET);
        }
        assert_eq!(reader.recent.len(), retained);
        assert!(reader.lookup(Some(WORKER), &frame(0), now).is_none());
        assert!(reader.lookup(Some(WORKER), &frame(2), now).is_some());
    }
}

#[test]
fn large_subtitles_on_a_paused_film_are_not_read_again_within_a_second() {
    // A found area around large subtitles on a 2560 x 1440 screen.
    let (width, height) = (2406, 288);
    let mut frame = CaptureResult::new(vec![0; 4 * 2406 * 288], width, height);
    assert!(frame.data.len() > PIXEL_BUDGET);
    assert!(is_kept(&frame));
    let mut reader = CaptureOcr::new(&TranslationConfig::default());
    let now = Instant::now();
    let at = |ms| now + Duration::from_millis(ms);
    insert(&mut reader, &frame, now, "subtitle");
    for ms in [250, 500, 750] {
        let reading = reader.lookup(Some(WORKER), &frame, at(ms));
        assert_eq!(reading.unwrap().text, "subtitle");
    }
    assert!(reader.lookup(Some(WORKER), &frame, at(1000)).is_none());
    insert(&mut reader, &frame, at(1000), "subtitle");
    *frame.data.last_mut().unwrap() = 1;
    insert(&mut reader, &frame, at(1250), "next");
    assert_eq!(reader.recent.len(), 1);

    // A whole screen is no subtitle area, and is not kept.
    let screen = CaptureResult::new(vec![0; 4 * 2560 * 1440], 2560, 1440);
    assert!(!is_kept(&screen));
}
