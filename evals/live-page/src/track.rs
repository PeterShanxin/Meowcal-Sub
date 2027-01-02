use crate::{Rect, W};

#[derive(Default)]
pub struct Tracker {
    next: usize,
    pub blocks: Vec<Block>,
}

pub struct Block {
    pub id: usize,
    pub bounds: Rect,
    pub lines: Vec<usize>,
    pub read: bool,
    pub text: String,
    ink: Vec<u16>,
}

fn stacked(a: Rect, b: Rect) -> bool {
    let h = a.height().max(b.height());
    let aligned = (a.x0 - b.x0).abs() <= h || (a.x0 + a.x1 - b.x0 - b.x1).abs() <= 2 * h;
    let gap = b.y0 - a.y1;
    let shorter = a.height().min(b.height());
    aligned && 5 * shorter >= 3 * h && gap * 2 > -h && gap * 2 < shorter
}

fn group(lines: &[Rect]) -> Vec<Block> {
    let mut order: Vec<_> = (0..lines.len()).collect();
    order.sort_by_key(|&i| lines[i].y0);
    let mut blocks: Vec<Block> = Vec::new();
    for i in order {
        let b = lines[i];
        if let Some(block) = blocks
            .iter_mut()
            .find(|t| t.lines.last().is_some_and(|&j| stacked(lines[j], b)))
        {
            block.lines.push(i);
            block.bounds.x0 = block.bounds.x0.min(b.x0);
            block.bounds.x1 = block.bounds.x1.max(b.x1);
            block.bounds.y1 = block.bounds.y1.max(b.y1);
        } else {
            blocks.push(Block {
                id: 0,
                bounds: b,
                lines: vec![i],
                read: true,
                text: String::new(),
                ink: Vec::new(),
            });
        }
    }
    blocks
}

// Count foreground pixels per column, ignoring blank margins and vertical shifts.
// Bright strokes can stay still while the picture moves underneath them.
fn profile(pixels: &[u8], b: Rect) -> Vec<u16> {
    let rows = || {
        (b.y0..b.y1).map(|y| {
            let row = y as usize * W;
            pixels[(row + b.x0 as usize) * 4..(row + b.x1 as usize) * 4]
                .as_chunks::<4>()
                .0
        })
    };
    let bright = rows().flatten().filter(|p| p[1] > 210).count();
    let light_background = bright * 2 > (b.width() * b.height()) as usize;
    let mut ink = vec![0; b.width() as usize];
    for row in rows() {
        for (v, p) in ink.iter_mut().zip(row) {
            *v += u16::from(if light_background {
                p[1] < 160
            } else {
                p[0].min(p[1]).min(p[2]) >= 238
            });
        }
    }
    let first = ink.iter().position(|&v| v > 0).unwrap_or(ink.len());
    ink.drain(..first);
    while ink.last() == Some(&0) {
        ink.pop();
    }
    ink
}

fn same_ink(a: &[u16], b: &[u16]) -> bool {
    if a.is_empty() || a.len() != b.len() {
        return false;
    }
    let diff: usize = a.iter().zip(b).map(|(x, y)| x.abs_diff(*y) as usize).sum();
    diff * 100 <= a.iter().map(|&v| v as usize).sum()
}

impl Tracker {
    pub fn apply(&mut self, readings: Vec<String>) -> usize {
        let mut jobs = 0;
        for (block, text) in self.blocks.iter_mut().filter(|b| b.read).zip(readings) {
            jobs += usize::from(!text.trim().is_empty() && block.text != text);
            block.text = text;
        }
        jobs
    }

    pub fn update(&mut self, lines: &[Rect], pixels: &[u8]) {
        let mut next = group(lines);
        let mut edges = Vec::new();
        for (i, block) in next.iter_mut().enumerate() {
            let b = block.bounds;
            block.ink = profile(pixels, b);
            for (j, old) in self.blocks.iter().enumerate() {
                let a = old.bounds;
                let dx = (a.x0 - b.x0)
                    .abs()
                    .min((a.x0 + a.x1 - b.x0 - b.x1).abs() / 2);
                let dy = (a.y0 - b.y0).abs();
                if dx <= 64 && dy <= 56 {
                    edges.push((dx + dy, i, j));
                }
            }
        }
        edges.sort_unstable();
        let mut taken = vec![false; self.blocks.len()];
        for (_, i, j) in edges {
            let block = &mut next[i];
            if taken[j] || block.id != 0 {
                continue;
            }
            taken[j] = true;
            let old = &mut self.blocks[j];
            block.id = old.id;
            block.text = std::mem::take(&mut old.text);
            if block.lines.len() == old.lines.len() && same_ink(&old.ink, &block.ink) {
                block.read = false;
                // Compare against the last read, so small changes cannot accumulate unnoticed.
                block.ink = std::mem::take(&mut old.ink);
            }
        }
        for block in &mut next {
            if block.id == 0 {
                self.next += 1;
                block.id = self.next;
            }
        }
        self.blocks = next;
    }
}
