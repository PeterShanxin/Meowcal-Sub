use crate::ocr::{CoreOcr, OcrError};
use serde_json::{json, Value};
use std::fs::OpenOptions;
use std::io::Write;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

fn record(value: Value) {
    let Some(path) = std::env::var_os("MEOWCAL_EVAL_TRACE") else {
        return;
    };
    if let Err(error) = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .and_then(|mut file| writeln!(file, "{value}"))
    {
        tracing::error!(%error, "Reader evaluation trace unavailable");
    }
}

pub(crate) fn open() -> Result<CoreOcr, OcrError> {
    let selector =
        std::env::var("MEOWCAL_EVAL_READER").map_err(|e| OcrError::InitError(e.to_string()))?;
    let start = Instant::now();
    let ocr = if selector == "embedded" {
        CoreOcr::pp_ocr()?
    } else if let Some(id) = selector.strip_prefix("pack:") {
        CoreOcr::pp_reader(Some(id))?
    } else if let Some(tag) = selector.strip_prefix("windows:") {
        CoreOcr::with_language(tag)?
    } else {
        return Err(OcrError::InitError("Unknown evaluation reader".into()));
    };
    record(json!({"reader":selector, "initMs":start.elapsed().as_secs_f64()*1000.0}));
    Ok(ocr)
}

pub(crate) fn visible(frame: &crate::capture::CaptureResult) -> bool {
    let pixel = |x| {
        let i = ((frame.height / 2 * frame.width + x) * 4) as usize;
        frame.data.get(i..i + 3)
    };
    frame.width >= 32
        && pixel(6) == Some(&[164, 192, 26][..])
        && pixel(frame.width - 7) == Some(&[141, 74, 202][..])
}

pub(crate) fn read(
    id: u64,
    captured: SystemTime,
    elapsed: Duration,
    text: Option<&str>,
    frame: &crate::capture::CaptureResult,
) {
    let utc = captured.duration_since(UNIX_EPOCH).unwrap_or_default();
    record(json!({"id":id,"utcMs":utc.as_secs_f64()*1000.0,
        "ms":elapsed.as_secs_f64()*1000.0,"text":text.unwrap_or_default(),"visible":text.is_some(),
        "width":frame.width,"height":frame.height}));
}
