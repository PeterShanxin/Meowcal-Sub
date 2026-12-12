//! OCR requests on the dedicated Core transport.
use super::{
    call, call_async, OcrInitializeResult, OcrLanguagesResult, OcrRecognizeParams,
    OcrRecognizeResult, Request, OCR,
};
use serde_json::json;
use std::time::Duration;

pub(crate) async fn install_source_pack(id: &str) -> Result<(), String> {
    let _activity = super::idle::activity();
    let _: serde_json::Value = call_async(
        &super::PACK_INSTALL,
        "ocrPackInstall",
        json!({"id": id}),
        Duration::from_secs(30 * 60),
        None,
        false,
    )
    .await?;
    Ok(())
}

pub fn ocr_languages_blocking() -> Result<Vec<String>, String> {
    call::<OcrLanguagesResult>(
        &OCR,
        "ocrLanguages",
        json!({}),
        Duration::from_secs(5),
        None,
        None,
        false,
    )
    .map(|result| result.languages)
}

/// Starts `engine` in the OCR process and returns the language Windows OCR
/// resolved, or `None` for PP-OCRv6, which takes no language.
pub fn ocr_initialize_blocking(
    engine: meowcal_core::ocr::Engine,
    language: Option<String>,
    max_threads: Option<u8>,
) -> Result<Option<String>, String> {
    initialize_reader(engine, language, max_threads, None)
}

pub(crate) fn initialize_reader(
    engine: meowcal_core::ocr::Engine,
    language: Option<String>,
    max_threads: Option<u8>,
    recognizer: Option<&str>,
) -> Result<Option<String>, String> {
    let mut params = json!({"engine":engine,"language":language});
    if let Some(id) = recognizer {
        params["recognizer"] = id.into();
    }
    if let Some(threads) = max_threads {
        params["maxThreads"] = threads.into();
    }
    call::<OcrInitializeResult>(
        &OCR,
        "ocrInitialize",
        params,
        Duration::from_secs(5),
        None,
        None,
        false,
    )
    .map(|result| result.resolved_language)
}

pub async fn ocr_recognize(
    params: OcrRecognizeParams,
    payload: Vec<u8>,
) -> Result<OcrRecognizeResult, String> {
    let timeout = Duration::from_millis(params.timeout_ms.min(30_000) + 2_000);
    call_async(
        &OCR,
        "ocrRecognizeBgra",
        Request::ocr(params, payload)?,
        timeout,
        None,
        false,
    )
    .await
}
