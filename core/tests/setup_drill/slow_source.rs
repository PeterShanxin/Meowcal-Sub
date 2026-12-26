//! Sources that deliver, but too slowly or a little at a time.
use crate::drill::{Drill, MIRROR, PRIMARY};
use crate::server::Reply;

const FILE: &[Reply] = &[Reply::File];

/// Two sources of equal speed; the primary's saved part decides the first choice.
fn started_on_primary(label: &str, saved: usize, primary: &[Reply], mirror: &[Reply]) -> Drill {
    let drill = Drill::sampled(label, primary, mirror);
    drill.put(&drill.primary_partial(), &drill.model()[..saved]);
    drill
}

#[test]
fn a_trickling_primary_is_not_chosen_over_a_fast_mirror() {
    let drill = Drill::sampled("trickle-start", &[Reply::Trickle(100)], FILE);
    drill.install().installed();
    assert!(drill.server.ranges(PRIMARY).is_empty());
}

#[test]
fn a_primary_that_slows_to_a_trickle_is_left_for_the_mirror() {
    let slows = &[Reply::SlowsAfter(600_000, 100)];
    let drill = started_on_primary("trickle-later", 3_000_000, slows, FILE);
    drill.install().installed();
    assert_eq!(drill.server.ranges(PRIMARY).len(), 1);
    assert_eq!(drill.server.ranges(MIRROR).len(), 1);
}

#[test]
fn a_slow_primary_is_taken_up_again_when_the_mirror_turns_out_worse() {
    for (label, mirror) in [
        ("mirror-slows", vec![Reply::SlowsAfter(600_000, 100)]),
        (
            "mirror-fails",
            vec![Reply::CutAfter(600_000), Reply::Status(503)],
        ),
    ] {
        let slow = &[Reply::SlowsAfter(600_000, 5 * 1024)];
        let drill = started_on_primary(label, 3_000_000, slow, &mirror);
        drill.install().installed();
        assert_eq!(drill.server.ranges(PRIMARY).len(), 2, "{label}");
    }
}

/// Every request starts fast, so each sample flatters the source that Setup
/// has just left.
#[test]
fn a_source_that_was_slower_is_not_taken_up_again() {
    let primary = &[Reply::SlowsAfter(600_000, 1024)];
    let mirror = &[Reply::SlowsAfter(600_000, 8 * 1024)];
    let drill = Drill::with_model("bursts", 1_200_000, primary, mirror);
    drill.install().installed();
    assert!(drill.server.ranges(PRIMARY).len() <= 1);
}

#[test]
fn a_short_outage_does_not_change_the_source() {
    let drill = started_on_primary("outage", 2_400_000, &[Reply::Outage], FILE);
    drill.install().installed();
    assert!(drill.server.ranges(MIRROR).is_empty());
}

#[test]
fn a_slow_primary_is_kept_when_the_mirror_is_no_faster() {
    let slow = &[Reply::Trickle(10 * 1024)];
    let drill = started_on_primary("both-slow", 3_600_000, slow, slow);
    drill.install().installed();
    assert!(drill.server.ranges(MIRROR).is_empty());
}

#[test]
fn a_connection_that_keeps_dropping_still_finishes() {
    let cut = &[Reply::CutAfter(40_000)];
    let drill = Drill::new("flaky", cut, cut);
    drill.install().installed();
    assert!(drill.server.ranges(MIRROR).is_empty());
}

#[test]
fn a_source_that_fails_once_after_a_drop_keeps_its_part() {
    let hiccup = &[Reply::CutAfter(250_000), Reply::Status(503), Reply::File];
    let drill = Drill::new("hiccup", hiccup, FILE);
    drill.install().installed();
    assert!(drill.server.ranges(MIRROR).is_empty());
}

#[test]
fn a_source_that_always_starts_over_does_not_retry_forever() {
    let steps: Vec<Reply> = (0..40)
        .map(|step| Reply::CutWithoutRange(if step % 2 == 0 { 40_000 } else { 20_000 }))
        .collect();
    let drill = Drill::new("restarts", &[Reply::Status(404)], &steps);
    drill.install().failed("ENGINE_DOWNLOAD_STREAM");
    assert!(drill.server.ranges(MIRROR).len() <= 6);
}
