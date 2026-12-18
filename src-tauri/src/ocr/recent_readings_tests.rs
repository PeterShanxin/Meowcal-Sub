use super::*;

const WORKER: (u32, u8) = (31, 2);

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
