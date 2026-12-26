use crate::{image::Bgr, reader::Cpu, recognize, track::Block, Rect, Result, W};
use rten_tensor::prelude::*;

pub struct Reader {
    cpu: Cpu,
    charset: Vec<String>,
}

impl Reader {
    pub fn new() -> Result<Self> {
        let bytes = include_bytes!("../../../core/models/ppocr/PP-OCRv6_rec_small.onnx");
        let dict = include_str!("../../../core/models/ppocr/PP-OCRv6_rec_small_dict.txt");
        Ok(Self {
            cpu: Cpu::new(bytes, 4)?,
            charset: dict.lines().chain([" "]).map(String::from).collect(),
        })
    }

    pub fn read(
        &self,
        pixels: &[u8],
        lines: &[Rect],
        blocks: &mut [Block],
        all: bool,
    ) -> Result<usize> {
        let mut crops = Vec::new();
        for b in blocks.iter().filter(|b| all || b.read) {
            for &j in &b.lines {
                let r = lines[j];
                let width = r.width() as usize;
                let mut data = Vec::with_capacity(width * r.height() as usize * 3);
                for y in r.y0..r.y1 {
                    let start = 4 * (y as usize * W + r.x0 as usize);
                    for p in pixels[start..start + 4 * width].as_chunks::<4>().0 {
                        data.extend_from_slice(&p[..3]);
                    }
                }
                crops.push((
                    j,
                    Bgr {
                        width,
                        height: r.height() as usize,
                        data,
                    },
                ));
            }
        }
        let mut results = vec![String::new(); lines.len()];
        crops.sort_by(|a, b| {
            let ratio = |p: &Bgr| p.width as f64 / p.height as f64;
            ratio(&a.1).total_cmp(&ratio(&b.1))
        });
        for chunk in crops.chunks(recognize::BATCH_SIZE) {
            let members: Vec<_> = chunk.iter().map(|c| &c.1).collect();
            let batch = recognize::batch(&members, false);
            let output = self.cpu.run(
                &[batch.count, 3, recognize::LINE_HEIGHT, batch.width],
                batch.data,
            )?;
            let shape = output.shape();
            if shape.len() != 3 || shape[0] != batch.count || shape[2] != self.charset.len() + 1 {
                return Err("unexpected recognition output".into());
            }
            let (row, classes) = (shape[1] * shape[2], shape[2]);
            let data = output.into_data();
            for ((j, _), values) in chunk.iter().zip(data.chunks_exact(row)) {
                let (text, score) = recognize::decode(values, classes, &self.charset);
                if score >= 0.5 {
                    results[*j] = text.trim().to_owned();
                }
            }
        }
        let mut jobs = 0;
        for block in blocks.iter_mut().filter(|b| all || b.read) {
            let text = block
                .lines
                .iter()
                .map(|&j| results[j].as_str())
                .collect::<Vec<_>>()
                .join(" ");
            if !all {
                jobs += usize::from(!text.trim().is_empty() && block.text != text);
                block.text = text;
            } else {
                std::hint::black_box(text);
            }
        }
        Ok(jobs)
    }
}
