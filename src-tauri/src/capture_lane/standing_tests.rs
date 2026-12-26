use super::*;
use crate::ocr::LineBox;
use crate::subtitle_queue::{Completion, Display, Presentation, SubtitleQueue};

const INTERVAL: Duration = Duration::from_millis(250);
const CUES: [&str; 4] = [
    "Where were you last night?",
    "Nobody told me about it.",
    "We should talk tomorrow.",
    "The train leaves at noon.",
];
const PAUSED: &str = "I never thought we would come back.";

fn at(text: &str, x: f32, y: f32) -> (String, LineBox) {
    let width = text.len() as f32 * 20.0;
    let area = LineBox {
        x,
        y,
        width,
        height: 46.0,
    };
    (text.to_owned(), area)
}

/// One area's band filter and cue queue, with a translator that answers at once.
struct Area {
    filter: BandFilter,
    queue: SubtitleQueue<()>,
    now: Instant,
    capture: u64,
    shown: Option<String>,
}

impl Area {
    fn new() -> Self {
        Self {
            filter: BandFilter::new(INTERVAL.as_millis() as u64),
            queue: SubtitleQueue::new(INTERVAL),
            now: Instant::now() + Duration::from_secs(1),
            capture: 0,
            shown: None,
        }
    }

    fn read(&mut self, lines: &[(String, LineBox)]) {
        let (lines, boxes) = lines.iter().cloned().unzip();
        let seen = OcrResult::with_boxes(lines, boxes, 1440.0);
        let observed = seen.text.clone();
        let kept = self.filter.apply_captured(
            seen,
            Eligibility::SubtitleLike,
            self.now,
            SystemTime::UNIX_EPOCH,
        );
        self.capture += 1;
        let frame = Frame {
            token: PipelineToken {
                session_id: 1,
                capture_id: self.capture,
            },
            region_generation: 0,
            text: cue_text(&kept, &self.filter, &observed),
            context_prompt: None,
            started: self.now,
            capture_ms: 5,
            ocr_ms: 40,
            sample_ms: INTERVAL.as_millis() as u64,
        };
        self.queue.observe(frame, !kept.is_empty(), self.now);
        if let Some(job) = self.queue.next_job(self.now) {
            let done = Completion {
                result: (),
                text: job.frame.text.clone(),
                presentation: Presentation::Translated,
                retryable: false,
            };
            self.queue.complete(&job, done, self.now);
        }
        match self.queue.next_display(self.now) {
            Some(Display::Show { job, .. }) => self.shown = Some(job.frame.text),
            Some(Display::Clear) => self.shown = None,
            None => {}
        }
        self.now += INTERVAL;
    }

    /// Lines of three seconds with a second between them, beside `sign`.
    fn play(&mut self, sign: &(String, LineBox)) {
        for cue in CUES.into_iter().chain(CUES) {
            for _ in 0..12 {
                self.read(&[at(cue, 420.0, 60.0), sign.clone()]);
            }
            for _ in 0..4 {
                self.read(std::slice::from_ref(sign));
            }
        }
    }
}

// The sign is left out of the line, so it must not make the same line look like
// another one once the line has stood long enough to be held as unchanging.
#[test]
fn a_paused_line_beside_a_sign_stays_until_it_leaves() {
    for x in [20.0, 1200.0] {
        for second_row in [None, Some("Not after what happened here.")] {
            let sign = at("SkyView TV", x, 60.0);
            let mut area = Area::new();
            area.play(&sign);
            let mut lines = vec![at(PAUSED, 420.0, 60.0), sign.clone()];
            lines.extend(second_row.map(|text| at(text, 420.0, 120.0)));
            let expected = second_row.map_or(PAUSED.to_owned(), |text| format!("{PAUSED} {text}"));
            for step in 0..120 {
                area.read(&lines);
                if step >= 4 {
                    assert_eq!(area.shown.as_deref(), Some(&*expected), "x={x} step={step}");
                }
            }
            for _ in 0..4 {
                area.read(std::slice::from_ref(&sign));
            }
            assert_eq!(area.shown, None, "x={x}: the line is gone");
        }
    }
}

#[test]
fn a_new_line_beside_a_sign_is_taken_on_its_second_reading() {
    let sign = at("SkyView TV", 1200.0, 60.0);
    let mut area = Area::new();
    area.play(&sign);
    let lines = [at(PAUSED, 420.0, 60.0), sign];
    area.read(&lines);
    assert_eq!(area.shown, None);
    area.read(&lines);
    assert_eq!(area.shown.as_deref(), Some(PAUSED));
}

// Going back a few seconds and playing to the paused line again is a new
// showing of it, however long it stood the first time.
#[test]
fn a_line_paused_on_is_read_in_full_when_the_film_goes_back() {
    let paused = [at(PAUSED, 420.0, 60.0), at("Not after that.", 540.0, 120.0)];
    let expected = format!("{PAUSED} Not after that.");
    let before = [at(CUES[1], 460.0, 120.0)];
    let mut area = Area::new();
    for (lines, readings) in [(&before[..], 8), (&[], 4), (&paused[..], 120)] {
        (0..readings).for_each(|_| area.read(lines));
    }
    assert_eq!(area.shown.as_deref(), Some(&*expected));
    for (lines, readings) in [(&before[..], 8), (&[], 4)] {
        (0..readings).for_each(|_| area.read(lines));
    }
    for step in 0..120 {
        area.read(&paused);
        if step >= 4 {
            assert_eq!(area.shown.as_deref(), Some(&*expected), "step={step}");
        }
    }
}

/// Rows of dialogue, and for how many readings they show.
type Showing<'a> = (&'a [&'a str], usize);

/// Show `film` with `mark` in the picture, and return the readings on which a
/// line was on screen without its words being in the translation.
fn lost(warm: bool, mark: Option<&(String, LineBox)>, film: &[Showing]) -> Vec<String> {
    let mut area = Area::new();
    let small = mark.is_some_and(|(_, place)| place.height < 28.0);
    let frame = |rows: &[&str]| {
        let mut lines: Vec<_> = (rows.iter().enumerate())
            .map(|(row, text)| {
                let x = 720.0 - text.len() as f32 * 10.0;
                at(text, x, 180.0 - 60.0 * (rows.len() - 1 - row) as f32)
            })
            .filter(|(text, _)| !text.is_empty())
            .collect();
        // The reader leaves out text much smaller than a line on its row.
        let hidden = small && !lines.is_empty();
        lines.extend(mark.filter(|_| !hidden).cloned());
        lines
    };
    if warm {
        for cue in CUES.iter().cycle().take(12) {
            (0..12).for_each(|_| area.read(&frame(&[cue])));
            (0..4).for_each(|_| area.read(&frame(&[])));
        }
    }
    let mut lost = Vec::new();
    for (rows, readings) in film {
        for step in 0..*readings {
            area.read(&frame(rows));
            let shown = area.shown.clone().unwrap_or_default();
            if step >= 5 && !rows.iter().all(|text| shown.contains(text)) {
                lost.push(format!("{rows:?} step {step}: {shown:?}"));
            }
        }
    }
    lost
}

// Dialogue may name a channel, be nothing but its name, stand for a minute, or
// come back after the film went back. No watermark, the same name included, may
// cost a line.
#[test]
fn no_line_is_taken_for_a_watermark() {
    const TWO: [&str; 2] = ["I never thought we would come back.", "Not after that."];
    const SONG: &str = "Every road leads home tonight";
    let films: [(&str, Vec<Showing>); 11] = [
        (
            "names in lines",
            vec![
                (&["I saw it on HBO last night."], 12),
                (&["They film it for CCTV now."], 12),
                (&["He posts it on bilibili."], 12),
            ],
        ),
        (
            "nothing but a name",
            vec![
                (&["HBO"], 12),
                (&[], 4),
                (&["bilibili"], 12),
                (&["CCTV"], 12),
            ],
        ),
        (
            "a name for a minute",
            vec![(&["HBO"], 240), (&[], 4), (&["HBO"], 12)],
        ),
        (
            "a line for a minute and a half",
            vec![(&["We should talk about HBO."], 360)],
        ),
        (
            "back to a paused line",
            vec![
                (&[CUES[1]], 8),
                (&TWO, 60),
                (&[CUES[1]], 8),
                (&[], 2),
                (&TWO, 60),
            ],
        ),
        ("back by a moment", vec![(&TWO, 60), (&[], 2), (&TWO, 60)]),
        (
            "back four times",
            vec![
                (&TWO, 56),
                (&[CUES[1]], 6),
                (&TWO, 56),
                (&[CUES[2]], 6),
                (&TWO, 56),
                (&[CUES[3]], 6),
                (&TWO, 56),
                (&[CUES[0]], 6),
                (&TWO, 56),
            ],
        ),
        (
            "the same beginning",
            vec![
                (&["I told you not to come here."], 12),
                (&["I told you not to trust him."], 12),
                (&["I told you."], 12),
            ],
        ),
        (
            "the same short line again",
            vec![
                (&["No."], 6),
                (&[CUES[0]], 8),
                (&["No."], 8),
                (&[], 3),
                (&["No."], 40),
            ],
        ),
        (
            "a row that stays while the next one changes",
            vec![
                (&[SONG, CUES[0]], 16),
                (&[SONG, CUES[1]], 16),
                (&[SONG, CUES[2]], 16),
                (&[SONG, ""], 24),
            ],
        ),
        (
            "a long line after a missed reading",
            vec![(&TWO, 60), (&[], 1), (&TWO, 40), (&[], 3), (&TWO, 40)],
        ),
    ];
    let mark = |text: &str, x: f32, y: f32, height: f32| {
        let mut mark = at(text, x, y);
        mark.1.height = height;
        mark
    };
    let mut marks = vec![None];
    for text in ["HBO", "CCTV", "bilibili"] {
        for x in [20.0, 1260.0] {
            // On another row, on the row of the dialogue, and too small there.
            marks.push(Some(mark(text, x, 30.0, 46.0)));
            marks.push(Some(mark(text, x, 180.0, 46.0)));
            marks.push(Some(mark(text, x, 192.0, 24.0)));
        }
    }
    let mut failures = Vec::new();
    for (name, film) in &films {
        for mark in &marks {
            for warm in [false, true] {
                for miss in lost(warm, mark.as_ref(), film).into_iter().take(1) {
                    failures.push(format!("{name}, {mark:?}, warm {warm}: {miss}"));
                }
            }
        }
    }
    assert!(
        failures.is_empty(),
        "{} lost:\n{}",
        failures.len(),
        failures.join("\n")
    );
}

// The price of that: a watermark is translated until it has outlasted enough
// dialogue, and from then on it stays out.
#[test]
fn a_watermark_that_outlasted_the_dialogue_stays_out() {
    for (x, y) in [(20.0, 30.0), (1260.0, 30.0), (20.0, 180.0), (1260.0, 180.0)] {
        let mark = at("HBO", x, y);
        let mut area = Area::new();
        for round in 0..20 {
            let line = at(CUES[round % CUES.len()], 420.0, 180.0);
            for step in 0..12 {
                area.read(&[line.clone(), mark.clone()]);
                if round >= 6 && step >= 5 {
                    assert_eq!(area.shown.as_deref(), Some(&*line.0), "x={x} y={y}");
                }
            }
            (0..4).for_each(|_| area.read(std::slice::from_ref(&mark)));
        }
    }
}

#[test]
fn a_name_in_latin_letters_is_a_line_in_any_language() {
    for script in ["Hans", "Hant", "Jpan", "Kore", "Cyrl", "Latn"] {
        for line in ["HBO", "CCTV", "bilibili"] {
            assert!(!is_stray(script, line), "{script} {line}");
        }
    }
    assert!(is_stray("Latn", "\u{4e00}"));
    assert!(is_stray("Hans", "x"));
}
