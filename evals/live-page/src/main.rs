#[allow(dead_code)]
#[path = "../../../core/src/ocr/ppocr/detect.rs"]
mod detect;
#[allow(dead_code)]
#[path = "../../../core/src/ocr/ppocr/image.rs"]
mod image;
#[path = "../../../core/src/ocr/ppocr/recognize.rs"]
mod recognize;

#[path = "../../../core/src/ocr/ppocr/directx_adapter.rs"]
mod adapter;
mod canvas;
mod cost;
mod dx;
mod engine_gpu_gate;
mod look;
mod playback;
mod read_blocks;
mod reader;
mod replay;
mod scene;
#[cfg(test)]
mod tests;
mod track;

use canvas::Canvas;
use detect::TextBox as Rect;
use reader::{Detector, WIDTHS};
use scene::SCENES;
use std::time::Instant;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const W: usize = 2560;
const H: usize = 1440;

impl Rect {
    fn width(self) -> i32 {
        self.x1 - self.x0
    }
    fn height(self) -> i32 {
        self.y1 - self.y0
    }
    fn iou(self, other: Self) -> f32 {
        let w = self.x1.min(other.x1) - self.x0.max(other.x0);
        let h = self.y1.min(other.y1) - self.y0.max(other.y0);
        let intersection = w.max(0) * h.max(0);
        intersection as f32
            / (self.width() * self.height() + other.width() * other.height() - intersection) as f32
    }
}

// Greedy one-to-one matches by intersection over union. A merged region cannot earn two hits.
fn matches(expected: &[Rect], actual: &[Rect]) -> Vec<Option<usize>> {
    let mut pairs = Vec::new();
    for (i, a) in expected.iter().enumerate() {
        for (j, b) in actual.iter().enumerate() {
            let overlap = a.iou(*b);
            if overlap >= 0.4 {
                pairs.push((overlap, i, j));
            }
        }
    }
    pairs.sort_by(|a, b| b.0.total_cmp(&a.0));
    let mut used = vec![false; actual.len()];
    let mut hits = vec![None; expected.len()];
    for (_, i, j) in pairs {
        if !used[j] && hits[i].is_none() {
            hits[i] = Some(j);
            used[j] = true;
        }
    }
    hits
}

fn percentile(times: &mut [f64], p: usize) -> f64 {
    times.sort_by(f64::total_cmp);
    times[(times.len() * p).div_ceil(100) - 1]
}

fn detection(name: &str) -> Result<()> {
    let mut canvas = Canvas::new()?;
    let mut frames = Vec::new();
    for tick in [0, 5, 10, 15, 20] {
        for scene in SCENES {
            let lines = scene.draw(&mut canvas, tick)?;
            frames.push((canvas.bgra().to_vec(), lines));
        }
    }
    println!("| reader | width | n | p50 ms | p95 ms | frames/s | CPU s/s | GPU % | small lines | all lines |");
    println!("|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|");
    for width in WIDTHS {
        let detector = Detector::new(name, width)?;
        if detector.detect(&frames[0].0)?.is_empty() {
            return Err("empty warm-up page".into());
        }
        let mut times = Vec::new();
        let mut outputs = Vec::new();
        let gpu = (name == "dx").then(cost::Gpu::start).flatten();
        let cpu = cost::cpu()?;
        let start = Instant::now();
        for (pixels, _) in &frames {
            let t = Instant::now();
            outputs.push(detector.detect(pixels)?);
            times.push(t.elapsed().as_secs_f64() * 1000.);
        }
        let seconds = start.elapsed().as_secs_f64();
        let cpu = (cost::cpu()? - cpu) / seconds;
        let gpu = gpu
            .and_then(|g| g.percent(seconds))
            .map_or_else(|| "-".into(), |g| format!("{g:.1}"));
        let (mut small, mut total, mut small_hits, mut hits) = (0, 0, 0, 0);
        for ((_, lines), found) in frames.iter().zip(outputs) {
            let truth: Vec<_> = lines.iter().map(|l| l.rect).collect();
            for (line, hit) in lines.iter().zip(matches(&truth, &found)) {
                total += 1;
                hits += i32::from(hit.is_some());
                if line.small {
                    small += 1;
                    small_hits += i32::from(hit.is_some());
                }
            }
        }
        println!("| {name} | {width} | {} | {:.1} | {:.1} | {:.2} | {cpu:.2} | {gpu} | {small_hits}/{small} ({:.1}%) | {hits}/{total} |",
            times.len(),percentile(&mut times,50),percentile(&mut times,95),frames.len() as f64/seconds,100.*small_hits as f64/small as f64);
    }
    Ok(())
}

fn main() -> Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    match args.as_slice() {
        [cmd, name] if cmd == "detect" => detection(name),
        [cmd] if cmd == "blocks" => replay::replay(),
        [cmd, path] if cmd == "look" => look::render(path),
        [cmd, name, width] if cmd == "pace" || cmd == "live" => {
            playback::measure(cmd == "live", name, width.parse()?)
        }
        _ => Err(
            "usage: live-page detect 2|4|8|dx, blocks, look FILE.png, or pace|live 2|4|8|dx WIDTH"
                .into(),
        ),
    }
}
