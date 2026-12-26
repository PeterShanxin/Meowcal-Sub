//! Render the measured HUD boxes with authored stand-ins. No translation calls.
use crate::{matches, scene::Scene, track::Tracker, Canvas, Detector, Result, H, W};
use std::{fs::File, io::BufWriter};

pub fn render(path: &str) -> Result<()> {
    let mut canvas = Canvas::new()?;
    let truth = Scene::Hud.draw(&mut canvas, 0)?;
    let lines = Detector::new("dx", 1600)?.detect(canvas.bgra())?;
    let mut tracker = Tracker::default();
    tracker.update(&lines, canvas.bgra());
    let labels = [
        "杜松渡口",
        "寻找旧渡船站",
        "沿着岸边的灯光前行",
        "海拔 816 米",
        "东风",
        "北码头",
        "体力 96 / 100",
        "行囊",
        "查看地图",
    ];
    let hits = matches(&truth.iter().map(|l| l.rect).collect::<Vec<_>>(), &lines);
    for block in tracker.blocks {
        let r = block.bounds;
        let h = r.height() / block.lines.len() as i32;
        let px = (h * 7 / 10).clamp(18, 42);
        let (x, y, w, height) = (r.x0 - 10, r.y0 - 5, r.width() + 20, r.height() + 10);
        canvas.fill(x, y, w, height, 0x7fe6ce);
        canvas.fill(x + 2, y + 2, w - 4, height - 4, 0x102736);
        for (row, line) in block.lines.iter().enumerate() {
            let label = hits
                .iter()
                .position(|hit| *hit == Some(*line))
                .and_then(|i| labels.get(i))
                .ok_or("unexpected HUD detection")?;
            canvas.text(
                x + 13,
                y + (height - px * 4 / 3 - h * (block.lines.len() as i32 - 1)) / 2 + h * row as i32,
                px,
                0xf3fff9,
                label,
            )?;
        }
    }
    let rgb: Vec<_> = canvas
        .bgra()
        .as_chunks::<4>()
        .0
        .iter()
        .flat_map(|&[b, g, r, _]| [r, g, b])
        .collect();
    let mut encoder = png::Encoder::new(BufWriter::new(File::create(path)?), W as u32, H as u32);
    encoder.set_color(png::ColorType::Rgb);
    let mut writer = encoder.write_header()?;
    writer.write_image_data(&rgb)?;
    writer.finish()?;
    Ok(())
}
