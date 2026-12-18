//! Opt-in release-profile measurement against external fixtures.
use super::super::*;
use crate::ocr_service::OcrService;
use serde::Deserialize;
use serde_json::{json, Value};
use std::error::Error;
use std::fs::{self, File};
use std::io::Write;
use std::path::Path;
use std::time::Instant;

type Result<T> = std::result::Result<T, Box<dyn Error>>;

#[derive(Deserialize)]
struct Frame {
    id: String,
    lang: String,
}

fn pack(lang: &str) -> Result<String> {
    let prefix = match lang {
        "ko" => "korean",
        "ru" | "uk" => "eslav",
        "kk" => "cyrillic",
        "ar" | "fa" | "ur" => "arabic",
        "th" => "th",
        "hi" | "mr" => "devanagari",
        "ta" => "ta",
        "te" => "te",
        "el" => "el",
        "vi" | "tr" | "pl" | "id" => "latin",
        "zh" => return Ok("PP-OCRv5_mobile_rec".into()),
        "en" => "en",
        _ => return Err(format!("unknown fixture language {lang}").into()),
    };
    Ok(format!("{prefix}_PP-OCRv5_mobile_rec"))
}

fn install_for_test(engine: &mut PpOcr, dir: &Path) -> Result<()> {
    let mut dict: Vec<String> = serde_json::from_slice(&fs::read(dir.join("charset.json"))?)?;
    dict.push(" ".into());
    engine.recognizer = ModelOptions::with_all_ops().load_file(dir.join("inference.onnx"))?;
    engine.charset = dict;
    // Test a padded line and a wider batch, independent of detector success.
    for (count, width) in [(1, 320), (2, 517)] {
        let out = engine.run(&engine.recognizer, Tensor::zeros(&[count, 3, 48, width]))?;
        let shape = out.shape();
        if shape.len() != 3
            || shape[0] != count
            || shape[1] == 0
            || shape[2] != engine.charset.len() + 1
        {
            return Err(format!("unexpected output {shape:?}").into());
        }
    }
    Ok(())
}

fn measure(
    engine: &PpOcr,
    pixels: &[u8],
    frame: &Frame,
    model: &str,
    log: &mut File,
) -> Result<()> {
    let start = Instant::now();
    let read = engine.recognize_bgra(pixels, 1280, 720)?;
    let ms = start.elapsed().as_secs_f64() * 1000.;
    // A separate pass exposes detector misses even when the confidence filter
    // suppresses every line. It also times the recognizer on actual detections.
    let bounded = within_bounds(&Bgr::from_bgra(pixels, 1280, 720));
    let boxes = engine.detect(&bounded)?;
    let crops: Vec<_> = boxes.iter().map(|b| crop(&bounded, b)).collect();
    let start = Instant::now();
    engine.recognize(&crops)?;
    let rec_ms = start.elapsed().as_secs_f64() * 1000.;
    let boxes: Vec<_> = boxes.iter().map(|b| [b.x0, b.y0, b.x1, b.y1]).collect();
    writeln!(
        log,
        "{}",
        json!({"id":frame.id,"model":model,"ms":ms,"rec_ms":rec_ms,
        "text":read.text,"boxes":boxes})
    )?;
    Ok(())
}

async fn dispatch(
    service: &OcrService,
    method: &str,
    params: Value,
    bytes: Vec<u8>,
) -> Result<Value> {
    Ok(service
        .dispatch(method, params.as_object().ok_or("expected object")?, bytes)
        .await
        .map_err(|e| format!("{}: {}", e.code, e.message))?)
}

#[tokio::test]
#[ignore = "requires the external OCR spike corpus and models"]
async fn measure_packs() -> Result<()> {
    let root = std::path::PathBuf::from(std::env::var("OCR_SPIKE_DIR")?);
    let threads: usize = std::env::var("OCR_SPIKE_THREADS")?.parse()?;
    assert!([2, 4].contains(&threads));
    let mut log = File::create(root.join(format!("results-{threads}.jsonl")))?;
    let frames: Vec<Frame> = serde_json::from_slice(&fs::read(root.join("frames.json"))?)?;
    let mut embedded = PpOcr::new()?;
    let mut local = PpOcr::new()?;
    embedded.limit_threads(Some(threads));
    local.limit_threads(Some(threads));
    let windows = OcrService::default();
    let languages = dispatch(&windows, "ocrLanguages", json!({}), vec![]).await?;
    writeln!(log, "{languages}")?;
    let tags: Vec<String> = serde_json::from_value(languages["languages"].clone())?;
    for group in frames.chunk_by(|a, b| a.lang == b.lang) {
        let lang = &group[0].lang;
        let model = pack(lang)?;
        let compat = install_for_test(&mut local, &root.join("models").join(&model));
        let loaded = compat.is_ok();
        writeln!(
            log,
            "{}",
            json!({"model":model,"lang":lang,"probe_error":compat.err().map(|e|e.to_string())})
        )?;
        let tag = tags
            .iter()
            .find(|s| s.split('-').next() == Some(lang.as_str()));
        let params = json!({"engine":"windows","language":tag,"width":1280,"height":720,"stride":5120,"timeoutMs":30000});
        if tag.is_some() && threads == 2 {
            dispatch(
                &windows,
                "ocrInitialize",
                json!({"engine":"windows","language":tag}),
                vec![],
            )
            .await?;
        }
        for (index, frame) in group.iter().enumerate() {
            let pixels = fs::read(root.join("frames").join(format!("{}.bgra", frame.id)))?;
            if index == 0 {
                embedded.recognize_bgra(&pixels, 1280, 720)?;
                if loaded {
                    local.recognize_bgra(&pixels, 1280, 720)?;
                }
                if tag.is_some() && threads == 2 {
                    dispatch(&windows, "ocrRecognizeBgra", params.clone(), pixels.clone()).await?;
                }
            }
            if loaded && index % 2 == 0 {
                measure(&local, &pixels, frame, &model, &mut log)?;
            }
            measure(&embedded, &pixels, frame, "embedded", &mut log)?;
            if loaded && index % 2 == 1 {
                measure(&local, &pixels, frame, &model, &mut log)?;
            }
            if tag.is_some() && threads == 2 {
                let params = params.clone();
                let start = Instant::now();
                let read = dispatch(&windows, "ocrRecognizeBgra", params, pixels).await?;
                writeln!(
                    log,
                    "{}",
                    json!({"id":frame.id,"model":"windows","ms":start.elapsed().as_secs_f64()*1000.,"text":read["text"]})
                )?;
            }
        }
    }
    Ok(())
}
