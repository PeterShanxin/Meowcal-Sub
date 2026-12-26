use super::*;

fn rect(x: i32, y: i32, w: i32, h: i32) -> Rect {
    Rect {
        x0: x,
        y0: y,
        x1: x + w,
        y1: y + h,
        confidence: 1.,
    }
}

#[test]
fn separate_status_labels_but_join_paragraph_lines() {
    let mut t = track::Tracker::default();
    let boxes = [
        rect(90, 80, 320, 60),
        rect(95, 175, 280, 36),
        rect(95, 214, 385, 37),
        rect(95, 320, 200, 43),
        rect(95, 395, 130, 39),
        rect(570, 175, 150, 36),
    ];
    t.update(&boxes, &vec![255; W * 440 * 4]);
    assert_eq!(t.blocks.len(), 5);
    assert_eq!(t.blocks[1].lines, [1, 2]);
}

#[test]
fn margin_shift_is_free_but_a_replacement_and_a_return_cost_a_read() {
    let mut tracker = track::Tracker::default();
    let mut pixels = vec![255; W * 90 * 4];
    let a = rect(10, 45, 90, 35);
    let b = rect(12, 21, 90, 35);
    for y in [32, 56] {
        pixels[(y * W + 20) * 4..(y * W + 32) * 4].fill(0);
    }
    tracker.update(&[a], &pixels);
    let id = tracker.blocks[0].id;
    assert!(tracker.blocks[0].read);
    tracker.update(&[b], &pixels);
    assert_eq!(tracker.blocks[0].id, id);
    assert!(!tracker.blocks[0].read);
    pixels[(32 * W + 24) * 4..(32 * W + 26) * 4].fill(255);
    tracker.update(&[b], &pixels);
    assert!(tracker.blocks[0].read);
    tracker.update(&[], &pixels);
    tracker.update(&[b], &pixels);
    assert_ne!(tracker.blocks[0].id, id);
    assert!(tracker.blocks[0].read);
}

#[test]
fn coverage_is_one_to_one_and_rejects_small_overlap() {
    let a = rect(0, 0, 100, 20);
    assert_eq!(matches(&[a, a], &[a]), [Some(0), None]);
    assert_eq!(matches(&[a], &[rect(50, 0, 100, 20)]), [None]);
}

#[test]
fn p95_retains_slow_frames() {
    let mut times: Vec<_> = (1..=20).rev().map(f64::from).collect();
    assert_eq!(percentile(&mut times, 50), 10.);
    assert_eq!(percentile(&mut times, 95), 19.);
}

#[test]
fn rechecking_the_same_words_does_not_fill_the_queue() {
    let mut t = track::Tracker::default();
    let pixels = vec![255; W * 50 * 4];
    let lines = [rect(20, 5, 80, 30)];
    for (text, want) in [("Pier", 1), ("Pier", 0), ("Gate", 1), ("", 0)] {
        // A blank profile always forces a new read.
        t.update(&lines, &pixels);
        assert!(t.blocks[0].read);
        assert_eq!(t.apply(vec![text.to_owned()]), want);
    }
}

#[test]
fn the_detector_rejects_unmeasured_shapes_and_backends() {
    assert!(Detector::new("dx", 0).is_err());
    assert!(Detector::new("6", 1600).is_err());
}
