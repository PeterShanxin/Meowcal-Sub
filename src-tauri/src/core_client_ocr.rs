//! OCR requests on the dedicated Core transport.
use super::{
    call, call_async, OcrInitializeResult, OcrLanguagesResult, OcrRecognizeParams,
    OcrRecognizeResult, Request, OCR,
};
use serde_json::json;
use std::sync::Arc;
use std::time::Duration;

/// Runs `ocrPackInstall` or `ocrPackRemove` on its own Core process, so a
/// download can run beside a session using its fallback reader. The process
/// ends with the request: an idle one would keep the storage configuration
/// fixed and be killed by an unrelated restart.
pub(crate) async fn manage_pack(
    method: &'static str,
    id: &str,
    progress: Option<Arc<dyn Fn(String) + Send + Sync>>,
) -> Result<(), String> {
    let _activity = super::idle::activity();
    let result = call_async::<serde_json::Value>(
        &super::PACK_INSTALL,
        method,
        json!({"id": id}),
        Duration::from_secs(30 * 60),
        progress,
        false,
    )
    .await
    .map(|_| ());
    let _ = tokio::task::spawn_blocking(super::release_pack_process).await;
    result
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

/// A busy or dead reader needs the normal request and recovery path.
pub(crate) fn live_ocr_pid() -> Option<u32> {
    let mut slot = OCR.get()?.try_lock().ok()?;
    let process = slot.as_mut()?;
    (!process.has_exited().ok()?).then(|| process.pid())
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
