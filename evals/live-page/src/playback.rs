//! The only screen capture entry point. Replay uses the same timing loop with prepared frames.
use crate::{
    cost, percentile, read_blocks::Reader, scene::Scene, track::Tracker, Canvas, Detector, Result,
    H, W,
};
use std::time::{Duration, Instant};
use windows::Win32::UI::{
    HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2},
    WindowsAndMessaging::{GetSystemMetrics, SM_CXSCREEN, SM_CYSCREEN},
};

const WINDOW: Duration = Duration::from_secs(15);
const PERIOD: Duration = Duration::from_millis(200);

pub fn measure(live: bool, name: &str, width: usize) -> Result<()> {
    if live {
        unsafe {
            SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)?;
            if GetSystemMetrics(SM_CXSCREEN) != W as i32
                || GetSystemMetrics(SM_CYSCREEN) != H as i32
            {
                return Err("live requires a 2560x1440 primary screen".into());
            }
        }
    }
    let mut canvas = Canvas::new()?;
    let detector = Detector::new(name, width)?;
    let mut frames = Vec::new();
    if !live {
        for tick in 0..20 {
            Scene::Video.draw(&mut canvas, tick)?;
            frames.push(canvas.bgra().to_vec());
        }
    }
    Scene::Video.draw(&mut canvas, 0)?;
    if detector.detect(canvas.bgra())?.is_empty() {
        return Err("empty warm-up".into());
    }
    let source = if live {
        "primary screen"
    } else {
        "generated video"
    };
    println!("\n{source}, {name} at {width}, 15 s per row\n");
    println!("| work | n | frames/s | p50 ms | p95 ms | CPU s/s | GPU % | boxes/frame | differing frames |");
    println!("|---|---:|---:|---:|---:|---:|---:|---:|---:|");
    for (work, paced, read) in [
        ("detect", false, false),
        ("detect at 5/s", true, false),
        ("detect + changed OCR at 5/s", true, true),
    ] {
        let reader = read.then(Reader::new).transpose()?;
        let mut tracker = Tracker::default();
        let mut times = Vec::new();
        let mut previous = None;
        let mut differing = 0;
        let mut boxes = 0;
        let gpu = cost::Gpu::start();
        let cpu = cost::cpu()?;
        let start = Instant::now();
        while start.elapsed() < WINDOW {
            let t = Instant::now();
            let pixels = if live {
                canvas.capture()?;
                canvas.bgra()
            } else {
                // Follow playback time, even when the detector misses a deadline.
                let tick = (start.elapsed().as_millis() / PERIOD.as_millis()) as usize;
                &frames[tick % frames.len()]
            };
            let lines = detector.detect(pixels)?;
            boxes += lines.len();
            if let Some(reader) = &reader {
                tracker.update(&lines, pixels);
                tracker.apply(reader.read(pixels, &lines, &tracker.blocks, false)?);
            }
            times.push(t.elapsed().as_secs_f64() * 1000.);
            // A frozen capture should be visible in the table without recording any screen data.
            let sample = pixels
                .iter()
                .step_by(4093)
                .fold(0u64, |s, p| s.rotate_left(7) ^ u64::from(*p));
            differing += usize::from(previous.replace(sample).is_some_and(|p| p != sample));
            if paced {
                let elapsed = start.elapsed();
                let next = PERIOD * ((elapsed.as_millis() / PERIOD.as_millis()) as u32 + 1);
                std::thread::sleep(next.min(WINDOW).saturating_sub(elapsed));
            }
        }
        let seconds = start.elapsed().as_secs_f64();
        let cpu = (cost::cpu()? - cpu) / seconds;
        let gpu = gpu
            .and_then(|g| g.percent(seconds))
            .map_or_else(|| "n/a".into(), |g| format!("{g:.1}"));
        let n = times.len();
        println!(
            "| {work} | {n} | {:.2} | {:.1} | {:.1} | {cpu:.2} | {gpu} | {:.1} | {differing}/{} |",
            n as f64 / seconds,
            percentile(&mut times, 50),
            percentile(&mut times, 95),
            boxes as f64 / n as f64,
            n - 1
        );
    }
    Ok(())
}
