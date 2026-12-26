use crate::{
    matches,
    read_blocks::Reader,
    scene::{Line, Scene, SCENES},
    track::{Block, Tracker},
    Canvas, Detector, Rect, Result,
};
use std::{collections::BTreeMap, time::Instant};

const STEPS: i32 = 20;
const SECONDS: f64 = STEPS as f64 / 5.;

#[derive(Default)]
struct Score {
    previous: BTreeMap<usize, (String, Option<usize>)>,
    groups: usize,
    expected: usize,
    predicted: usize,
    kept: usize,
    common: usize,
    unchanged: usize,
    rereads: usize,
    changes: usize,
    missed: usize,
    exact: usize,
}

// A correct group contains every line of one visible source block and no extra line.
impl Score {
    fn observe(&mut self, truth: &[Line], lines: &[Rect], blocks: &[Block]) {
        let expected: Vec<_> = truth.iter().map(|l| l.rect).collect();
        let hits = matches(&expected, lines);
        let mut current = BTreeMap::new();
        self.predicted += blocks.len();
        for group in truth.chunk_by(|a, b| a.id == b.id) {
            let id = group[0].id;
            let text = group
                .iter()
                .map(|l| l.text.as_str())
                .collect::<Vec<_>>()
                .join(" ");
            let indices: Vec<_> = truth
                .iter()
                .zip(&hits)
                .filter(|(l, _)| l.id == id)
                .filter_map(|(_, h)| *h)
                .collect();
            let found = blocks.iter().find(|b| {
                b.lines.len() == group.len()
                    && indices.len() == group.len()
                    && indices.iter().all(|j| b.lines.contains(j))
            });
            let track = found.map(|b| b.id);
            self.expected += 1;
            self.groups += usize::from(found.is_some());
            self.exact += usize::from(
                found.is_some_and(|b| b.text.split_whitespace().eq(text.split_whitespace())),
            );
            let previous = self.previous.get(&id);
            if let Some((_, old)) = previous {
                self.common += 1;
                self.kept += usize::from(track.is_some() && track == *old);
            }
            if previous.is_some_and(|(s, _)| *s == text) {
                self.unchanged += 1;
                self.rereads += usize::from(
                    blocks
                        .iter()
                        .any(|b| b.read && b.lines.iter().any(|j| indices.contains(j))),
                );
            } else if !self.previous.is_empty() {
                self.changes += 1;
                self.missed += usize::from(!found.is_some_and(|b| b.read));
            }
            current.insert(id, (text, track));
        }
        self.previous = current;
    }
}

#[derive(Default)]
struct Run {
    score: Score,
    all: usize,
    reads: usize,
    jobs: usize,
    first_ms: f64,
    track_ms: f64,
    all_ms: f64,
    read_ms: f64,
}

fn run(scene: Scene, detector: &Detector, reader: &Reader, canvas: &mut Canvas) -> Result<Run> {
    let mut run = Run::default();
    let mut tracker = Tracker::default();
    for tick in 0..=STEPS {
        let truth = scene.draw(canvas, tick)?;
        let pixels = canvas.bgra();
        let lines = detector.detect(pixels)?;
        let start = Instant::now();
        tracker.update(&lines, pixels);
        let tracking = start.elapsed().as_secs_f64() * 1000.;
        let blocks = &mut tracker.blocks;
        let mut measure = |all| -> Result<()> {
            let start = Instant::now();
            let jobs = reader.read(pixels, &lines, blocks, all)?;
            let elapsed = start.elapsed().as_secs_f64() * 1000.;
            if tick == 0 {
                if !all {
                    run.first_ms = elapsed;
                }
            } else if all {
                run.all_ms += elapsed;
                run.all += blocks.len();
            } else {
                run.track_ms += tracking;
                run.read_ms += elapsed;
                run.reads += blocks.iter().filter(|b| b.read).count();
                run.jobs += jobs;
            }
            Ok(())
        };
        measure(tick % 2 == 0)?;
        measure(tick % 2 != 0)?;
        run.score.observe(&truth, &lines, blocks);
    }
    Ok(run)
}

pub fn replay() -> Result<()> {
    let detector = Detector::new("dx", 1600)?;
    let reader = Reader::new()?;
    let mut canvas = Canvas::new()?;
    let n = STEPS as f64;
    let mut runs = Vec::new();
    println!("| scene | first read ms | blocks all/selected | all ms/frame | track ms/frame | selected ms/frame | source changes/s | selected/s |");
    println!("|---|---:|---:|---:|---:|---:|---:|---:|");
    for scene in SCENES {
        let r = run(scene, &detector, &reader, &mut canvas)?;
        println!(
            "| {scene:?} | {:.1} | {}/{} | {:.2} | {:.2} | {:.2} | {:.2} | {:.2} |",
            r.first_ms,
            r.all,
            r.reads,
            r.all_ms / n,
            r.track_ms / n,
            r.read_ms / n,
            r.score.changes as f64 / SECONDS,
            r.reads as f64 / SECONDS
        );
        runs.push((scene, r));
    }
    println!("\n| scene | complete groups | predicted | same ID | wrong rereads | missed changes | exact text after reuse |");
    println!("|---|---:|---:|---:|---:|---:|---:|");
    for (scene, r) in &runs {
        let s = &r.score;
        println!(
            "| {scene:?} | {}/{} | {} | {}/{} ({:.1}%) | {}/{} | {}/{} | {}/{} |",
            s.groups,
            s.expected,
            s.predicted,
            s.kept,
            s.common,
            100. * s.kept as f64 / s.common as f64,
            s.rereads,
            s.unchanged,
            s.missed,
            s.changes,
            s.exact,
            s.expected
        );
    }
    estimates(&runs);
    Ok(())
}

// Short, warm x64 requests from docs/evidence/2026-12-06-automatic-profile.md.
// Constant service times are scenarios, not percentiles of page completion.
fn estimates(runs: &[(Scene, Run)]) {
    println!("\n| translation | ms/job | jobs/s capacity | 12 blocks s | 24 blocks s | 32 blocks s | 40 blocks s |");
    println!("|---|---:|---:|---:|---:|---:|---:|");
    for (engine, ms) in [("GPU", 58.), ("GPU", 66.), ("CPU", 194.), ("CPU", 220.)] {
        let page = |blocks: f64| blocks * ms / 1000.;
        println!(
            "| {engine} | {ms} | {:.2} | {:.2} | {:.2} | {:.2} | {:.2} |",
            1000. / ms,
            page(12.),
            page(24.),
            page(32.),
            page(40.)
        );
    }
    println!("\n| scene | requests/s | GPU busy at 58 ms | CPU busy at 194 ms |");
    println!("|---|---:|---:|---:|");
    for (scene, r) in runs {
        let rate = r.jobs as f64 / SECONDS;
        println!(
            "| {scene:?} | {rate:.2} | {:.1}% | {:.1}% |",
            rate * 5.8,
            rate * 19.4
        );
    }
}
