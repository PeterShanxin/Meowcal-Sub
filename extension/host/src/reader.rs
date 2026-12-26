//! Reads the text in pictures from the browser.

use crate::browser::Browser;
use crate::core_process::{CoreError, CoreProcess, Lifeline};
use crate::messages::{Frame, Part, Reply, TextLine};
use crate::options::Options;
use crate::queue::Queue;
use crate::timings::Timings;
use crate::worker::Worker;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

const READ_LIMIT_MS: u32 = 5000;
/// As in the desktop app: more only when translation leaves the processor alone.
const THREADS_BESIDE_CPU: u32 = 2;
const THREADS_BESIDE_GPU: u32 = 4;
/// Below this, what Core read is more often a texture than a letter.
const MIN_CONFIDENCE: f64 = 0.6;
const MAX_FAILURES: u32 = 3;
/// Core closes the connection after a larger picture.
const MAX_SIDE: u32 = 4096;

pub type Reader = Worker<Frame>;

/// Which processor translates. The translator finds out after the reader started.
#[derive(Default)]
pub struct Load {
    translates_on_gpu: AtomicBool,
}

impl Load {
    pub fn translation_is_on(&self, backend: &Value) {
        self.translates_on_gpu
            .store(backend == "gpu", Ordering::Relaxed);
    }

    fn reader_threads(&self) -> u32 {
        if self.translates_on_gpu.load(Ordering::Relaxed) {
            THREADS_BESIDE_GPU
        } else {
            THREADS_BESIDE_CPU
        }
    }
}

pub fn start(
    options: Options,
    load: Arc<Load>,
    browser: Arc<Browser>,
    timings: Arc<Timings>,
) -> Reader {
    Worker::start(browser.clone(), move |frames, lifeline| {
        run(&options, &load, frames, lifeline, &browser, &timings)
    })
}

fn run(
    options: &Options,
    load: &Load,
    frames: &Queue<Frame>,
    lifeline: &Arc<Lifeline>,
    browser: &Browser,
    timings: &Timings,
) -> Result<(), CoreError> {
    let mut core = start_core(options, load, lifeline)?;
    let _ = browser.send(&Reply::Ready(Part::Reader));
    while let Some(frame) = frames.next() {
        let received = timings.now();
        let pixels = to_bgra(&frame).ok_or(CoreError::new("invalid-message"))?;
        let decoded = timings.now();
        let mut failures = 0;
        let answer = loop {
            match recognize(&mut core, load, &frame, &pixels) {
                Ok(answer) => break answer,
                Err(error) => {
                    failures += 1;
                    if failures == MAX_FAILURES || lifeline.is_cut() {
                        return Err(error);
                    }
                    // Core closes itself after a picture it could not finish in time.
                    drop(core);
                    core = start_core(options, load, lifeline)?;
                }
            }
        };
        timings.write(&json!({
            "taken": frame.at, "received": received, "decoded": decoded, "read": timings.now(),
        }));
        let _ = browser.send(&Reply::Read {
            id: frame.id,
            lines: text_lines(&answer, frame.height),
        });
    }
    Ok(())
}

fn start_core(
    options: &Options,
    load: &Load,
    lifeline: &Arc<Lifeline>,
) -> Result<CoreProcess, CoreError> {
    let mut core = CoreProcess::start(&options.core, options, lifeline)?;
    core.request(
        "ocrInitialize",
        json!({ "engine": "ppOcrV6", "maxThreads": load.reader_threads() }),
    )?;
    Ok(core)
}

fn recognize(
    core: &mut CoreProcess,
    load: &Load,
    frame: &Frame,
    pixels: &[u8],
) -> Result<Value, CoreError> {
    let params = json!({
        "width": frame.width, "height": frame.height, "stride": frame.width * 4,
        "timeoutMs": READ_LIMIT_MS, "engine": "ppOcrV6", "maxThreads": load.reader_threads(),
    });
    core.request_with_body("ocrRecognizeBgra", params, pixels)
}

fn to_bgra(frame: &Frame) -> Option<Vec<u8>> {
    let mut pixels = STANDARD.decode(&frame.pixels).ok()?;
    let expected = u64::from(frame.width) * u64::from(frame.height) * 4;
    let fits = frame.width <= MAX_SIDE && frame.height <= MAX_SIDE;
    if pixels.is_empty() || pixels.len() as u64 != expected || !fits {
        return None;
    }
    for pixel in pixels.as_chunks_mut::<4>().0 {
        pixel.swap(0, 2);
    }
    Some(pixels)
}

fn text_lines(answer: &Value, height: u32) -> Vec<TextLine> {
    let list = |name: &str| answer[name].as_array().cloned().unwrap_or_default();
    let boxes = list("boxes");
    let confidence = list("lineConfidence");
    let part = |value: &Value| value.as_f64().unwrap_or_default() / f64::from(height);
    list("lines")
        .iter()
        .enumerate()
        .filter(|(index, _)| {
            let score = confidence
                .get(*index)
                .and_then(|item| item["recognition"].as_f64());
            score.is_none_or(|score| score >= MIN_CONFIDENCE)
        })
        .filter_map(|(index, text)| {
            let area = boxes.get(index)?;
            let top = part(&area["y"]);
            Some(TextLine {
                text: text.as_str()?.trim().into(),
                top,
                bottom: top + part(&area["height"]),
            })
        })
        .filter(|line| !line.text.is_empty())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(pixels: &[u8]) -> Frame {
        Frame {
            id: 1,
            width: 1,
            height: 2,
            pixels: STANDARD.encode(pixels),
            at: 0.0,
        }
    }

    #[test]
    fn turns_the_colours_around_for_core() {
        let bgra = to_bgra(&frame(&[1, 2, 3, 4, 5, 6, 7, 8])).unwrap();
        assert_eq!(bgra, [3, 2, 1, 4, 7, 6, 5, 8]);
    }

    /// Core closes the connection when the size is wrong, so it must not get such a picture.
    #[test]
    fn refuses_a_picture_of_another_size() {
        assert!(to_bgra(&frame(&[1, 2, 3, 4])).is_none());
        let mut tall = frame(&[0; 4 * 4097]);
        tall.height = 4097;
        assert!(to_bgra(&tall).is_none());
    }

    #[test]
    fn keeps_sure_lines_with_their_place() {
        let answer = json!({
            "lines": ["Where are you?", "~~", " "],
            "boxes": [
                { "x": 0, "y": 50, "width": 9, "height": 25 },
                { "x": 0, "y": 0, "width": 9, "height": 9 },
                { "x": 0, "y": 0, "width": 9, "height": 9 }
            ],
            "lineConfidence": [
                { "detection": 0.9, "recognition": 0.98 },
                { "detection": 0.9, "recognition": 0.2 },
                { "detection": 0.9, "recognition": null }
            ]
        });
        let expected = TextLine {
            text: "Where are you?".into(),
            top: 0.5,
            bottom: 0.75,
        };
        assert_eq!(text_lines(&answer, 100), [expected]);
    }
}
