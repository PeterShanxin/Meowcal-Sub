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
        for cue in CUES {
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
