use crate::{detect, dx::DirectX, image::Bgr, Rect, Result, H, W};
use rten::{Model, ModelOptions, RunOptions, ThreadPool};
use rten_tensor::{prelude::*, Tensor};
use std::sync::Arc;

pub const DETECTOR: &[u8] = include_bytes!("../../../core/models/ppocr/PP-OCRv6_det_small.onnx");
pub const WIDTHS: [usize; 4] = [960, 1280, 1600, 2560];

pub struct Cpu(Model, RunOptions);

impl Cpu {
    pub fn new(bytes: &'static [u8], threads: usize) -> Result<Self> {
        let model = ModelOptions::with_all_ops().load_static_slice(bytes)?;
        let pool = Arc::new(ThreadPool::with_num_threads(threads));
        Ok(Self(
            model,
            RunOptions::default().with_thread_pool(Some(pool)),
        ))
    }

    pub fn run(&self, shape: &[usize], data: Vec<f32>) -> Result<Tensor<f32>> {
        let input = Tensor::from_data(shape, data);
        self.0
            .run_one(input.view().into(), Some(self.1.clone()))?
            .into_tensor::<f32>()
            .ok_or_else(|| "expected a float tensor".into())
    }
}

enum Backend {
    Cpu(Box<Cpu>),
    Dx(DirectX),
}

pub struct Detector {
    backend: Backend,
    width: usize,
    height: usize,
}

impl Detector {
    pub fn new(name: &str, width: usize) -> Result<Self> {
        if !WIDTHS.contains(&width) {
            return Err("choose 960, 1280, 1600 or 2560".into());
        }
        // Use the actual requested input, including widths above Core's subtitle cap.
        let height = detect::round_to_32(width * H / W);
        let backend = match name {
            "2" | "4" | "8" => Backend::Cpu(Box::new(Cpu::new(DETECTOR, name.parse()?)?)),
            "dx" => Backend::Dx(DirectX::new(width, height)?),
            _ => return Err("choose 2, 4, 8 or dx".into()),
        };
        Ok(Self {
            backend,
            width,
            height,
        })
    }

    pub fn detect(&self, bgra: &[u8]) -> Result<Vec<Rect>> {
        let (w, h) = (self.width, self.height);
        let image = Bgr::from_bgra(bgra, W, H);
        let mut data = vec![0.; 3 * w * h];
        image.write_detector_input(&mut data, w, h);
        let map = match &self.backend {
            Backend::Cpu(cpu) => {
                let out = cpu.run(&[1, 3, h, w], data)?;
                if out.shape() != [1, 1, h, w] {
                    return Err("unexpected detector output".into());
                }
                out.into_data()
            }
            Backend::Dx(dx) => dx.run(&data, w, h)?,
        };
        Ok(detect::boxes(&map, w, h, W, H))
    }
}
