//! Static split-line identity and geometry regressions.
use super::*;

#[test]
fn overlap_at_a_static_separator_cannot_restart_the_cue() {
    for held_ms in [7_500, 20_000] {
        for seam in ["MEOWCAL LAB / I", "MEOWCAL LAB /I"] {
            let mut tracker = BandTracker::new(942.0, 250);
            let full = ["MEOWCAL LAB / DEMO".to_owned()];
            let original = [rect(251., 121., 439., 41.)];
            for t in (0..held_ms).step_by(250) {
                tracker.observe(&full, &original, t);
            }
            let split = [seam.to_owned(), "DEMO".to_owned()];
            let boxes = [rect(252., 121., 329., 41.), rect(559., 122., 129., 39.)];
            for t in [held_ms, held_ms + 250, held_ms + 500, held_ms + 750] {
                let result = if t < held_ms + 500 {
                    tracker.observe(&split, &boxes, t)
                } else {
                    tracker.observe(&full, &original, t)
                };
                assert!(result.included.is_empty());
                assert_eq!(result.decisions[0].cue_id, 1);
            }
            let cue = ["We're ready / I".to_owned(), "can go".to_owned()];
            tracker.observe(&cue, &boxes, held_ms + 1_000);
            let next = tracker.observe(&cue, &boxes, held_ms + 1_250);
            assert_eq!(next.included[0].lines, [0, 1]);
            assert_eq!(next.decisions[0].cue_id, 2);
        }
    }
}

fn rect(x: f32, y: f32, width: f32, height: f32) -> LineBox {
    LineBox {
        x,
        y,
        width,
        height,
    }
}

#[test]
fn a_real_change_still_recovers_after_a_pause() {
    let first = rect(252., 121., 329., 41.);
    let second = rect(559., 122., 129., 39.);
    for (before, left, right, boxes, blank) in [
        (
            "Next room / 7",
            "Next room / 1",
            "7",
            [first, second],
            false,
        ),
        ("When arrive", "When I", "arrive", [first, second], false),
        (
            "We wait / home",
            "We wait / I",
            "home",
            [rect(252., 121., 291., 41.), second],
            false,
        ),
        (
            "We wait / home",
            "We wait / I",
            "home",
            [first, rect(559., 137., 129., 39.)],
            false,
        ),
        (
            "We wait / home",
            "We wait / I",
            "home",
            [rect(290., 121., 291., 41.), second],
            false,
        ),
        (
            "We wait / home",
            "We wait / I",
            "home",
            [first, second],
            true,
        ),
        (
            "The sailor is waiting here.",
            "The tailor",
            "is waiting here.",
            [first, second],
            false,
        ),
    ] {
        let mut tracker = BandTracker::new(942.0, 250);
        let origin = [rect(251., 121., 439., 41.)];
        for t in (0..20_000).step_by(250) {
            tracker.observe(&[before.to_owned()], &origin, t);
        }
        if blank {
            tracker.observe(&[], &[], 20_000);
        }
        let changed = [left.to_owned(), right.to_owned()];
        tracker.observe(&changed, &boxes, 20_250);
        let result = tracker.observe(&changed, &boxes, 20_500);
        assert_eq!(result.included[0].lines, [0, 1], "{left} {right}");
        assert_eq!(result.decisions[0].cue_id, 2);
    }
}

#[test]
fn overlap_does_not_hide_a_new_letter_in_ongoing_dialogue() {
    let mut tracker = BandTracker::new(942.0, 250);
    let origin = [rect(251., 121., 439., 41.)];
    for t in (0..4_000).step_by(250) {
        tracker.observe(&["Do we / agree".to_owned()], &origin, t);
    }
    let boxes = [rect(252., 121., 329., 41.), rect(559., 122., 129., 39.)];
    let lines = ["Do we / I".to_owned(), "agree".to_owned()];
    tracker.observe(&lines, &boxes, 4_000);
    let result = tracker.observe(&lines, &boxes, 4_250);
    assert_eq!(result.included[0].lines, [0, 1]);
    assert_eq!(result.decisions[0].cue_id, 2);
}

#[test]
fn a_small_or_excessive_overlap_cannot_merge_real_words() {
    for (width, expected) in [(310., false), (329., true), (375., false)] {
        assert_eq!(
            super::super::band_geometry::overlapping_split(
                rect(252., 121., width, 41.),
                rect(559., 122., 129., 39.),
                (251., 690.)
            ),
            expected
        );
    }
}
