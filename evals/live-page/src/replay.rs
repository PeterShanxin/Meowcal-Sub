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

struct Seen {
    text: String,
    track: Option<usize>,
    position: (i32, i32),
}

#[derive(Default)]
struct Score {
    previous: BTreeMap<usize, Seen>,
    groups: usize,
    expected: usize,
    predicted: usize,
    kept: usize,
    common: usize,
    moved: usize,
    followed: usize,
    unchanged: usize,
    rereads: usize,
    changes: usize,
    missed: usize,
    exact: usize,
    exact_all: usize,
}

// A correct group contains every line of one visible source block and no extra line.
impl Score {
    fn observe(&mut self, truth: &[Line], lines: &[Rect], blocks: &[Block], all: &[String]) {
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
            let found = blocks.iter().position(|b| {
                b.lines.len() == group.len()
                    && indices.len() == group.len()
                    && indices.iter().all(|j| b.lines.contains(j))
            });
            let exact = |s: &str| s.split_whitespace().eq(text.split_whitespace());
            self.exact_all += usize::from(found.is_some_and(|i| exact(&all[i])));
            let found = found.map(|i| &blocks[i]);
            let track = found.map(|b| b.id);
            let position = (group[0].rect.x0, group[0].rect.y0);
            self.expected += 1;
            self.groups += usize::from(found.is_some());
            self.exact += usize::from(found.is_some_and(|b| exact(&b.text)));
            let previous = self.previous.get(&id);
            if let Some(old) = previous {
                let kept = usize::from(track.is_some() && track == old.track);
                self.common += 1;
                self.kept += kept;
                if old.position != position {
                    self.moved += 1;
                    self.followed += kept;
                }
            }
            if previous.is_some_and(|old| old.text == text) {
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
            current.insert(
                id,
                Seen {
                    text,
                    track,
                    position,
                },
            );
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
        let mut baseline = Vec::new();
        let mut measure = |all| -> Result<()> {
            let start = Instant::now();
            let readings = reader.read(pixels, &lines, &tracker.blocks, all)?;
            let elapsed = start.elapsed().as_secs_f64() * 1000.;
            if all {
                baseline = readings;
                if tick > 0 {
                    run.all_ms += elapsed;
                    run.all += baseline.len();
                }
            } else {
                let count = readings.len();
                let jobs = tracker.apply(readings);
                if tick == 0 {
                    run.first_ms = elapsed;
                } else {
                    run.track_ms += tracking;
                    run.read_ms += elapsed;
                    run.reads += count;
                    run.jobs += jobs;
                }
            }
            Ok(())
        };
        measure(tick % 2 == 0)?;
        measure(tick % 2 != 0)?;
        run.score
            .observe(&truth, &lines, &tracker.blocks, &baseline);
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
    println!("\n| scene | complete groups | predicted | same ID | same ID if moved | wrong rereads | missed changes | exact all | exact after reuse |");
    println!("|---|---:|---:|---:|---:|---:|---:|---:|---:|");
    for (scene, r) in &runs {
        let s = &r.score;
        let ratio = |hits: usize, total: usize| {
            if total == 0 {
                "—".to_owned()
            } else {
                format!("{hits}/{total}")
            }
        };
        println!(
            "| {scene:?} | {}/{} | {} | {}/{} ({:.1}%) | {} | {}/{} | {} | {}/{} | {}/{} |",
            s.groups,
            s.expected,
            s.predicted,
            s.kept,
            s.common,
            100. * s.kept as f64 / s.common as f64,
            ratio(s.followed, s.moved),
            s.rereads,
            s.unchanged,
            ratio(s.missed, s.changes),
            s.exact_all,
            s.expected,
            s.exact,
            s.expected
        );
    }
    estimates(&runs);
    Ok(())
}

// Warm English requests, build C in docs/evidence/2026-12-18-nuc-core.md.
// Constant service times are scenarios, not percentiles of page completion.
fn estimates(runs: &[(Scene, Run)]) {
    const GPU: f64 = 59.2;
    const CPU: f64 = 203.9;
    println!("\n| translation | ms/job | jobs/s capacity | 12 blocks s | 20 blocks s | 24 blocks s | 32 blocks s | 40 blocks s |");
    println!("|---|---:|---:|---:|---:|---:|---:|---:|");
    for (engine, ms) in [("GPU", GPU), ("GPU", 73.3), ("CPU", CPU), ("CPU", 257.7)] {
        let page = |blocks: f64| blocks * ms / 1000.;
        println!(
            "| {engine} | {ms} | {:.2} | {:.2} | {:.2} | {:.2} | {:.2} | {:.2} |",
            1000. / ms,
            page(12.),
            page(20.),
            page(24.),
            page(32.),
            page(40.)
        );
    }
    println!("\n| scene | requests/s | worker load at {GPU} ms | worker load at {CPU} ms |");
    println!("|---|---:|---:|---:|");
    for (scene, r) in runs {
        let rate = r.jobs as f64 / SECONDS;
        println!(
            "| {scene:?} | {rate:.2} | {:.1}% | {:.1}% |",
            rate * GPU / 10.,
            rate * CPU / 10.
        );
    }
}
