use super::*;
use crate::subtitle_queue::{Completion, Presentation, SubtitleQueue};

const REREADS: &[(&str, &str)] = &[
    (
        "I never said it would be easy.",
        "I never said it wou1d be easy",
    ),
    ("Meet me at gate 17.", "Meet me at gate 17"),
    ("Ready?", "READY!"),
    ("It’s nearly dawn.", "It's nearly dawn."),
    ("That‘s our train!", "That's our train"),
    ("I can't go.", "Ican't go."),
    ("You can't wait.", "Youcan't wait."),
    ("He can't hear.", "Hecan't hear."),
    ("She can't swim.", "Shecan't swim."),
    ("It can't last.", "Itcan't last."),
    ("We can't stop.", "Wecan't stop."),
    ("They can't see.", "Theycan't see."),
    ("Come back soon.", "Come  back soon."),
    ("Listen closely.", "Listenclosely."),
    ("Look up there.", "Look upthere."),
    ("One more step.", "Onemore step."),
    ("Leave the light on.", "Leave thelight on."),
    ("Is anyone there?", "Is any one there?"),
    ("Good morning.", "Goodmorning"),
    ("Welcome home!", "Welcome, home!"),
    ("Please stay.", "Please… stay."),
    ("Tomorrow at noon.", "Tomorrow, at noon."),
    ("- Follow me!", "Follow me!"),
    ("Wait! - Come back!", "Wait! Come back!"),
    ("- Where? - Here.", "Where? Here."),
    ("Keep going…", "Keep going..."),
    ("Call Mia.", "CALL MIA"),
    ("Room 12B", "Room 12b."),
    ("Train 41 is late.", "Train41 is late."),
    ("Platform 2", "Platform 2!"),
    ("Arrive at 21:49.", "Arrive at 21:49"),
    ("我们回家吧。", "我们回家吧"),
    ("你去哪儿？", "你 去 哪 儿？"),
    ("保持干净。", "保持干淨。"),
    ("乾淨的水", "乾凈的水"),
    ("马上出发！", "马上 出发。"),
    ("第 3 集", "第3集"),
    ("駅で待って。", "駅で待って"),
    ("また明日！", "また 明日"),
    ("한 번 더", "한번 더"),
    ("내일 만나요.", "내일 만나요!"),
    ("Vamos juntos.", "VAMOS juntos"),
    ("Merci beaucoup !", "Merci beaucoup!"),
];

fn jobs(scan: &str, reading: &str, retry: bool) -> Vec<(u64, String)> {
    let mut lines = [reading; 16];
    if retry {
        lines[..2].fill(scan);
    }
    read_area(scan, &lines, retry)
}

fn read_area(scan: &str, lines: &[&str], retry: bool) -> Vec<(u64, String)> {
    read_with(scan, lines, retry, Eligibility::AnyText)
}

fn read_with(scan: &str, lines: &[&str], retry: bool, mode: Eligibility) -> Vec<(u64, String)> {
    let interval = Duration::from_millis(250);
    let start = Instant::now() + interval;
    let mut queue = SubtitleQueue::new(interval);
    let mut jobs = Vec::new();
    let mut first = Some(scan.to_string());
    let mut filter = BandFilter::new(250);
    for (step, &line) in (0_u32..).zip(lines) {
        let now = start + interval * step;
        let seen = if line.is_empty() {
            OcrResult::empty()
        } else if !mode.requires_subtitle_shape() {
            OcrResult::new(vec![line.into()])
        } else {
            OcrResult::with_boxes(
                vec![line.into()],
                vec![crate::ocr::LineBox {
                    x: 310.0,
                    y: 40.0,
                    width: 380.0,
                    height: 38.0,
                }],
                1000.0,
            )
        };
        let observed = seen.text.clone();
        let kept = filter.apply_captured(seen, mode, now, SystemTime::UNIX_EPOCH);
        let text = cue_text(&kept, &filter, &observed);
        let eligible = !kept.is_empty() && crate::ocr_gate::classify(&text, 2, mode).is_none();
        let frame = Frame {
            token: PipelineToken {
                session_id: 1,
                capture_id: step.into(),
            },
            region_generation: 0,
            text,
            context_prompt: None,
            started: now,
            capture_ms: 5,
            ocr_ms: 40,
            sample_ms: 250,
        };
        if let Some(text) = first.take() {
            queue.read(
                Frame {
                    text,
                    ..frame.clone()
                },
                CueInput::Scan,
                now,
            );
        }
        queue.observe(frame, eligible, now);
        if let Some(job) = queue.next_job(now) {
            let retryable = retry && jobs.is_empty();
            jobs.push((job.cue_id, job.frame.text.clone()));
            let done = Completion {
                result: (),
                text: String::new(),
                presentation: if retryable {
                    Presentation::Preserve
                } else {
                    Presentation::Translated
                },
                retryable,
            };
            queue.complete(&job, done, now);
        }
        queue.next_display(now);
    }
    jobs
}

#[test]
fn short_second_line_survives_discovery() {
    assert_eq!(
        read_area("Gate 17", &["Gate 19", "Gate 19", ""], false),
        [(1, "Gate 17".into()), (2, "Gate 19".into())]
    );
    assert_eq!(
        read_with(
            "Gate 17",
            &["Gate 19", "Gate 19", ""],
            false,
            Eligibility::SubtitleLike
        ),
        [(1, "Gate 17".into()), (2, "Gate 19".into())]
    );
}

#[test]
fn a_scan_survives_a_blank_or_a_single_reading_of_a_longer_line() {
    for lines in [&["", "", ""][..], &["Wait for me", ""]] {
        assert_eq!(read_area("Wait", lines, false), [(1, "Wait".into())]);
    }
}

#[test]
fn a_digit_inside_a_word_only_matches_at_handover() {
    assert_eq!(
        read_area("I would", &["", "I wou1d", "I wou1d"], false),
        [(1, "I would".into())]
    );
    assert_eq!(
        read_area("I would", &["I would", "I wou1d", "I wou1d"], false),
        [(1, "I would".into()), (2, "I wou1d".into())]
    );
}

#[test]
fn a_found_line_is_translated_once_despite_slightly_different_readings() {
    for &(scan, reading) in REREADS {
        assert_eq!(
            jobs(scan, reading, false),
            [(1, scan.to_string())],
            "{reading}"
        );
    }
}

#[test]
fn a_found_area_translates_each_confirmed_change_once() {
    for (scan, reading) in [
        ("Meet me at gate 17.", "Meet me at gate 19."),
        ("Please ask Mia.", "Please ask Leo."),
        ("Code A1B", "Code A2B"),
        ("Room 1B", "Room 2B"),
        ("We should go now.", "We should go out."),
        ("I can hear you.", "I can't hear you."),
        ("请到第17号门。", "请到第19号门。"),
    ] {
        assert_eq!(
            jobs(scan, reading, false),
            [(1, scan.into()), (2, reading.into())]
        );
    }
}

#[test]
fn found_area_releases_changed_gate_before_retry() {
    let (scan, reading) = ("Meet me at gate 17.", "Meet me at gate 19.");
    assert_eq!(
        jobs(scan, reading, true),
        [(1, scan.into()), (2, reading.into())]
    );
}
