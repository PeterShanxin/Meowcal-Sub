use super::*;

const REGION: f32 = 1440.0;
const INTERVAL: u64 = 250;
const CUES: [&str; 6] = [
    "We have to leave before dark.",
    "No.",
    "Where did you hide the letter?",
    "Nobody told me about the meeting.",
    "Yes.",
    "The last train left an hour ago.",
];
const MARK: &str = "SkyView TV";

fn centred(text: &str) -> (String, LineBox) {
    let width = text.len() as f32 * 20.0;
    let area = LineBox {
        x: 700.0 - width / 2.0,
        y: 100.0,
        width,
        height: 46.0,
    };
    (text.to_owned(), area)
}

fn mark(text: &str, x: f32) -> (String, LineBox) {
    let area = LineBox {
        x,
        y: 112.0,
        width: 140.0,
        height: 24.0,
    };
    (text.to_owned(), area)
}

/// Feed one reading and return the text that would be translated.
fn read(tracker: &mut BandTracker, lines: &[(String, LineBox)], at_ms: u64) -> String {
    let (texts, boxes): (Vec<String>, Vec<LineBox>) = lines.iter().cloned().unzip();
    let banding = tracker.observe(&texts, &boxes, at_ms);
    let kept: Vec<&str> = banding
        .included
        .iter()
        .flat_map(|group| group.lines.iter().map(|index| texts[*index].as_str()))
        .collect();
    kept.join(" ")
}

/// Play cues of two seconds with a second between them. `frame` says what is
/// read given the cue on screen. Returns what each cue and each gap forwarded.
fn play(
    tracker: &mut BandTracker,
    count: usize,
    from_ms: u64,
    frame: impl Fn(Option<&str>, usize) -> Vec<(String, LineBox)>,
) -> (Vec<Vec<String>>, Vec<Vec<String>>) {
    let (mut cues, mut gaps) = (Vec::new(), Vec::new());
    for index in 0..count {
        let (mut shown, mut between) = (Vec::new(), Vec::new());
        for step in 0..12 {
            let cue = (step < 8).then_some(CUES[index % CUES.len()]);
            let at = from_ms + (index * 12 + step) as u64 * INTERVAL;
            let text = read(tracker, &frame(cue, index * 12 + step), at);
            if !text.is_empty() {
                if cue.is_some() {
                    shown.push(text);
                } else {
                    between.push(text);
                }
            }
        }
        cues.push(shown);
        gaps.push(between);
    }
    (cues, gaps)
}

// A small watermark is dropped while a larger line shares its row, so it is
// read only between lines. The row used to look as if it jumped from the
// dialogue to the watermark and back, and nearly every line was held.
#[test]
fn a_watermark_read_only_between_lines_does_not_mute_the_dialogue() {
    for x in [20.0, 1270.0] {
        let mut tracker = BandTracker::new(REGION, INTERVAL);
        let (cues, gaps) = play(&mut tracker, 40, 0, |cue, _| {
            vec![cue.map_or_else(|| mark(MARK, x), centred)]
        });
        for (index, shown) in cues.iter().enumerate() {
            assert!(!shown.is_empty(), "x={x}: cue {index} was held");
            assert!(shown.iter().all(|text| text == CUES[index % CUES.len()]));
        }
        assert!(
            gaps[3..].iter().all(Vec::is_empty),
            "x={x}: the watermark alone is not a line: {gaps:?}"
        );
    }
}

#[test]
fn a_watermark_read_with_every_line_stays_out_of_the_translation() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let (cues, gaps) = play(&mut tracker, 40, 0, |cue, _| {
        cue.map(centred)
            .into_iter()
            .chain([mark(MARK, 1270.0)])
            .collect()
    });
    for (index, shown) in cues.iter().enumerate().skip(3) {
        assert!(!shown.is_empty(), "cue {index} was held");
        assert!(
            shown.iter().all(|text| text == CUES[index % CUES.len()]),
            "cue {index}: {shown:?}"
        );
    }
    assert!(gaps[3..].iter().all(Vec::is_empty), "{gaps:?}");
}

#[test]
fn watermarks_at_both_ends_and_their_misreads_stay_out() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let (cues, gaps) = play(&mut tracker, 40, 0, |cue, step| {
        let right = if step % 7 == 3 { "SkyVlew TV" } else { MARK };
        cue.map(centred)
            .into_iter()
            .chain([mark("CH 5", 20.0), mark(right, 1270.0)])
            .collect()
    });
    for (index, shown) in cues.iter().enumerate().skip(12) {
        assert!(
            !shown.is_empty() && shown.iter().all(|text| text == CUES[index % CUES.len()]),
            "cue {index}: {shown:?}"
        );
    }
    assert!(gaps[12..].iter().all(Vec::is_empty), "{gaps:?}");
}

#[test]
fn a_known_watermark_left_alone_for_minutes_is_not_translated_again() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let frame = |cue: Option<&str>, _: usize| vec![cue.map_or_else(|| mark(MARK, 1270.0), centred)];
    play(&mut tracker, 10, 0, frame);
    for step in 0..1_200u64 {
        let text = read(
            &mut tracker,
            &[mark(MARK, 1270.0)],
            30_000 + step * INTERVAL,
        );
        assert_eq!(text, "", "step {step}");
    }
    let (cues, _) = play(&mut tracker, 10, 330_000, frame);
    assert!(cues.iter().all(|shown| !shown.is_empty()), "{cues:?}");
}

// Short lines come back in the same place with other lines between them. They
// are drawn where those lines were, which a watermark never is.
#[test]
fn a_short_line_that_keeps_coming_back_is_still_dialogue() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let (cues, _) = play(&mut tracker, 60, 0, |cue, step| {
        cue.map(|text| centred(if step / 12 % 2 == 0 { "No." } else { text }))
            .into_iter()
            .collect()
    });
    assert!(cues.iter().all(|shown| !shown.is_empty()), "{cues:?}");
}

// A paused line stands as still as the watermark beside it, and one word of it
// may then change.
#[test]
fn a_line_changed_after_a_pause_is_translated_beside_a_flickering_watermark() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let marks = ["SkyView TV", "SkyView TV", "8kyVicw", "8kyVicw", ""];
    let frame = |line: &str, step: u64| {
        let mut lines = vec![centred(line)];
        let text = marks[(step / 3 % 5) as usize];
        if !text.is_empty() {
            lines.push(mark(text, 1270.0));
        }
        lines
    };
    for step in 0..80 {
        read(
            &mut tracker,
            &frame("The sailor is waiting here.", step),
            step * INTERVAL,
        );
    }
    let after: Vec<String> = (80..92)
        .map(|step| {
            read(
                &mut tracker,
                &frame("The tailor is waiting here.", step),
                step * INTERVAL,
            )
        })
        .collect();
    assert!(
        after.iter().any(|text| text.contains("tailor")),
        "{after:?}"
    );
}

fn sign(x: f32) -> (String, LineBox) {
    (
        MARK.to_owned(),
        LineBox {
            x,
            y: 100.0,
            width: 200.0,
            height: 46.0,
        },
    )
}

// A sign as large as the dialogue moves from one end of the row to the other.
#[test]
fn a_sign_that_changes_sides_does_not_mute_the_dialogue() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let beside = |x: f32| {
        move |cue: Option<&str>, _: usize| -> Vec<(String, LineBox)> {
            cue.map(centred).into_iter().chain([sign(x)]).collect()
        }
    };
    play(&mut tracker, 10, 0, beside(20.0));
    let (cues, _) = play(&mut tracker, 10, 30_000, beside(1220.0));
    let held: Vec<usize> = (0..10).filter(|index| cues[*index].is_empty()).collect();
    assert!(held.is_empty(), "cues held after the move: {held:?}");
}

#[path = "band_moving_sign_tests.rs"]
mod moving_sign;

// Each sign holds still while it is up, but the next one is elsewhere. A sign
// that is gone has outlasted nothing, so its readings still count as jumps.
#[test]
fn signs_shown_one_after_another_across_the_row_still_scatter() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let signs = [
        ("Main St", 10.0),
        ("Bakery", 1290.0),
        ("Hotel Lux", 640.0),
        ("EXIT 4", 1200.0),
        ("No parking", 60.0),
    ];
    let mut forwarded = Vec::new();
    for step in 0..240u64 {
        let (words, x) = signs[(step / 8 % 5) as usize];
        let text = read(&mut tracker, &[mark(words, x)], step * INTERVAL);
        if step >= 40 && !text.is_empty() {
            forwarded.push(text);
        }
    }
    assert!(forwarded.is_empty(), "{forwarded:?}");
}

// A side label that changes while one line is paused leaves that line standing.
// Its next version still has to come through.
#[test]
fn a_paused_line_is_released_by_a_confirmed_change_when_the_side_label_changed() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let frame = |line: &str, step: u64| {
        let label = if step < 20 { MARK } else { "CINEMA" };
        [centred(line), mark(label, 1270.0)]
    };
    for step in 0..80 {
        let lines = frame("The sailor is waiting here.", step);
        read(&mut tracker, &lines, step * INTERVAL);
    }
    let after: Vec<String> = (80..92)
        .map(|step| {
            let lines = frame("The tailor is waiting here.", step);
            read(&mut tracker, &lines, step * INTERVAL)
        })
        .collect();
    assert!(
        after.iter().any(|text| text.contains("tailor")),
        "{after:?}"
    );
}

// Two speakers may have their own places on the row. A line that left before
// the others came has outlasted nothing.
#[test]
fn a_line_repeated_after_others_were_shown_beside_its_place_is_dialogue() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let at = |text: &str, x: f32| {
        let mut line = centred(text);
        line.1.x = x;
        line
    };
    let script = [
        ("No.", 400.0),
        ("I never saw it.", 600.0),
        ("Ask the captain.", 600.0),
        ("No.", 400.0),
        ("Then who did it?", 600.0),
        ("No.", 400.0),
    ];
    for (index, (text, x)) in script.iter().enumerate() {
        let shown = (0..8).any(|step| {
            let at_ms = (index * 8 + step) as u64 * INTERVAL;
            read(&mut tracker, &[at(text, *x)], at_ms) == *text
        });
        assert!(shown, "line {index} was held");
    }
}

// Time off the screen is not time spent standing.
#[test]
fn a_short_line_that_returns_after_a_gap_has_not_stood_through_it() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let mut returned = false;
    for step in 0..60u64 {
        let label = mark(if step < 20 { MARK } else { "CINEMA" }, 1270.0);
        let label = (
            label.0,
            LineBox {
                height: 46.0,
                y: 100.0,
                ..label.1
            },
        );
        let shown = !(4..40).contains(&step);
        let lines: Vec<_> = shown
            .then(|| centred("No."))
            .into_iter()
            .chain([label])
            .collect();
        let text = read(&mut tracker, &lines, step * INTERVAL);
        returned |= step >= 40 && text.contains("No.");
    }
    assert!(returned, "the returning line was held");
}

// Other dialogue read over the paused line proves it was not a watermark, so
// the same words must come through when they return.
#[test]
fn a_paused_line_that_returns_after_other_dialogue_is_translated_again() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let mut returned = 0;
    for step in 0..104u64 {
        let label = if step < 20 { MARK } else { "CINEMA" };
        let line = if (80..88).contains(&step) {
            "Nobody told me about the meeting."
        } else {
            "The sailor is waiting here."
        };
        let lines = [centred(line), mark(label, 1270.0)];
        let text = read(&mut tracker, &lines, step * INTERVAL);
        returned += usize::from(step >= 88 && text.contains("sailor"));
    }
    assert!(returned >= 8, "returning line forwarded {returned} times");
}

// A label that changes and drops out must not cost the row its place: with part
// of it known and part not yet, the row would seem to jump.
#[test]
fn dialogue_beside_a_label_that_changes_is_never_held() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let (cues, _) = play(&mut tracker, 60, 0, |cue, step| {
        let label = [MARK, "CH 5", "CINEMA"][step / 50 % 3];
        let width = label.len() as f32 * 20.0;
        let area = LineBox {
            x: 1420.0 - width,
            y: 100.0,
            width,
            height: 46.0,
        };
        cue.map(centred)
            .into_iter()
            .chain((step % 9 != 4).then(|| (label.to_owned(), area)))
            .collect()
    });
    for (index, shown) in cues.iter().enumerate() {
        let line = CUES[index % CUES.len()];
        assert!(
            shown.iter().any(|text| text.contains(line)),
            "cue {index} was held"
        );
    }
}

#[test]
fn dialogue_can_name_the_channel_in_a_new_position_after_proof() {
    for faded in [false, true] {
        let mut tracker = BandTracker::new(REGION, INTERVAL);
        for step in 0..96 {
            let line = if step < 88 {
                (CUES[step / 8 % CUES.len()].into(), sign(620.0).1)
            } else {
                ("Which channel?".into(), sign(900.0).1)
            };
            let lines = [sign(20.0), line];
            let shown = &lines[usize::from(faded && step >= 88)..];
            let text = read(&mut tracker, shown, step as u64 * INTERVAL);
            assert!(step < 95 || text == "Which channel?", "{text}");
        }
        let heard = (96..104).any(|at| read(&mut tracker, &[sign(900.0)], at * INTERVAL) == MARK);
        assert!(heard, "the spoken channel name was removed, faded: {faded}");
    }
}
