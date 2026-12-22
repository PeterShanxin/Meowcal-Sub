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
    for (index, shown) in cues.iter().enumerate().skip(4) {
        assert!(
            !shown.is_empty() && shown.iter().all(|text| text == CUES[index % CUES.len()]),
            "cue {index}: {shown:?}"
        );
    }
    assert!(gaps[4..].iter().all(Vec::is_empty), "{gaps:?}");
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

// The sign's fixed edge used to make the whole row look as if it held still.
#[test]
fn scene_text_moving_past_a_known_sign_is_held() {
    let mut tracker = BandTracker::new(REGION, INTERVAL);
    let sign = || mark("Main St", 10.0);
    play(&mut tracker, 6, 0, |cue, _| {
        cue.map(centred).into_iter().chain([sign()]).collect()
    });
    let mut forwarded = Vec::new();
    for step in 0..240u64 {
        let words = ["EXIT 4", "Bakery", "No parking", "Hotel Lux"][(step / 6 % 4) as usize];
        let moving = LineBox {
            x: 200.0 + (step * 397 % 1100) as f32,
            y: 100.0,
            width: 160.0,
            height: 40.0,
        };
        let lines = [sign(), (words.to_owned(), moving)];
        let text = read(&mut tracker, &lines, 18_000 + step * INTERVAL);
        if step >= 60 && !text.is_empty() {
            forwarded.push(text);
        }
    }
    assert!(forwarded.is_empty(), "{forwarded:?}");
}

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
