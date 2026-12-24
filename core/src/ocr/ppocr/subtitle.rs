//! Short-lived detections for the embedded CPU subtitle reader.

use super::{Bgr, NativeResult, OcrError, PpOcr, TextBox};
use std::time::{Duration, Instant};

const MAX_AREAS: usize = 6;
const MAX_PIXELS: usize = 512 * 1024;
const MAX_REUSES: u8 = 3;
const REFRESH: Duration = Duration::from_secs(1);

#[derive(Default)]
pub(crate) struct SubtitleAreas(Vec<Detection>);

struct Detection {
    area: u64,
    started: Instant,
    reuses: u8,
    image: Bgr,
    boxes: Vec<TextBox>,
}

impl SubtitleAreas {
    pub(crate) fn clear(&mut self) {
        self.0.clear();
    }

    pub(crate) fn read(
        &mut self,
        reader: &PpOcr,
        area: u64,
        bytes: &[u8],
        width: u32,
        height: u32,
    ) -> Result<NativeResult, OcrError> {
        let previous = self
            .0
            .iter()
            .position(|d| d.area == area)
            .map(|i| self.0.remove(i));
        if width as usize * height as usize > MAX_PIXELS
            || width.max(height) as usize > super::MAX_SIDE
            || (width.min(height) as usize) < super::MIN_SIDE
        {
            return reader.recognize_bgra(bytes, width, height);
        }
        let mut next = None;
        let result = reader.read_with(bytes, width, height, |image| {
            let started = Instant::now();
            let detection = match previous {
                Some(mut d) if d.matches(image, started) => {
                    d.reuses += 1;
                    d
                }
                _ => Detection {
                    area,
                    started,
                    reuses: 0,
                    boxes: reader.detect(image)?,
                    image: image.clone(),
                },
            };
            let boxes = detection.boxes.clone();
            next = Some(detection);
            Ok(boxes)
        })?;
        if let Some(detection) = next.filter(|d| {
            (1..=2).contains(&result.lines.len())
                && result.lines.len() == d.boxes.len()
                && result.line_confidence.as_ref().is_some_and(|scores| {
                    scores
                        .iter()
                        .all(|s| s.is_some_and(|s| s.recognition >= 0.95))
                })
        }) {
            if self.0.len() == MAX_AREAS {
                self.0.remove(0);
            }
            self.0.push(detection);
        }
        Ok(result)
    }
}

impl Detection {
    fn matches(&self, image: &Bgr, now: Instant) -> bool {
        self.reuses < MAX_REUSES
            && now.duration_since(self.started) < REFRESH
            && self.image.width == image.width
            && self.image.height == image.height
            && self
                .boxes
                .iter()
                .all(|b| holds_white_strokes(&self.image, image, b))
            && !changed(&self.image, image, &self.boxes)
    }
}

// Only solid white subtitles give the change test a stable reference.
// A dim line still fading in or out needs its own detection.
fn holds_white_strokes(image: &Bgr, current: &Bgr, b: &TextBox) -> bool {
    let mut ink = 0;
    for y in b.y0..b.y1 {
        for x in b.x0..b.x1 {
            if image
                .pixel(x as usize, y as usize)
                .iter()
                .all(|&v| v >= 244)
            {
                // Reject a replacement before scanning the rest of the strip.
                if current
                    .pixel(x as usize, y as usize)
                    .iter()
                    .any(|&v| v < 212)
                {
                    return false;
                }
                ink += 1;
                if ink >= b.x1 - b.x0 {
                    return true;
                }
            }
        }
    }
    false
}

// Check the whole strip against the last full detection. Moving straight
// edges change many pixels but few corners. A faint new line creates a
// cluster of corners even before it has any bright pixels.
fn changed(old: &Bgr, new: &Bgr, boxes: &[TextBox]) -> bool {
    const TILE: usize = 16;
    let mut counts = vec![0u8; old.width.div_ceil(TILE)];
    let mut above = vec![[0i16; 3]; old.width];
    let light = |p: &[u8; 3]| (p[0] as i16 + 2 * p[1] as i16 + p[2] as i16) / 4;
    for (y, (a, b)) in old
        .data
        .chunks_exact(old.width * 3)
        .zip(new.data.chunks_exact(old.width * 3))
        .enumerate()
    {
        if y % TILE == 0 {
            counts.fill(0);
        }
        let mut left = [0i16; 3];
        for (x, (p, q)) in a
            .as_chunks::<3>()
            .0
            .iter()
            .zip(b.as_chunks::<3>().0)
            .enumerate()
        {
            let current = light(q);
            let previous = light(p);
            let delta = (previous - current).abs();
            // Coloured text can match the brightness of what it covers.
            let mut stroke = false;
            for c in 0..3 {
                let value = q[c] as i16;
                let horizontal = value - left[c];
                stroke |=
                    (p[c] as i16 - value).abs() >= 16 && (horizontal - above[x][c]).abs() >= 12;
                above[x][c] = horizontal;
                left[c] = value;
            }
            // Solid white strokes should stay put even as the scene moves
            // through their antialiased edges. Recheck a fade immediately.
            if delta > 160 || (previous.max(current) >= 244 && delta >= 32) {
                return true;
            }
            let inside = || {
                boxes.iter().any(|b| {
                    (b.x0..b.x1).contains(&(x as i32)) && (b.y0..b.y1).contains(&(y as i32))
                })
            };
            // Don't perpetuate a crop that already left bright ink outside.
            if current >= 192 && !inside() {
                return true;
            }
            if stroke && !inside() {
                let count = &mut counts[x / TILE];
                *count += 1;
                if *count >= 8 {
                    return true;
                }
            }
        }
    }
    false
}

#[cfg(test)]
#[path = "subtitle_tests.rs"]
mod tests;
