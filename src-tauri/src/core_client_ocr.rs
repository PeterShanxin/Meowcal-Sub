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

/// Overlap only the reader handshake with window creation. Home still asks
/// Windows for the current languages and can start a reader if this fails.
pub fn preconnect_ocr() {
    use super::{readiness, HELLO_TIMEOUT, OCR_KILL};
    let Ok(generation) = readiness::generation() else {
        return;
    };
    let Ok(mut slot) = OCR.get_or_init(|| std::sync::Mutex::new(None)).try_lock() else {
        return;
    };
    // A queued startup task may first run after shutdown invalidated the
    // generation. Cached installation metadata survives that invalidation.
    if slot.is_some() || super::recovery::stopped() || readiness::cached_status().is_none() {
        return;
    }
    let deadline = std::time::Instant::now() + HELLO_TIMEOUT;
    if let Ok(reader) = super::spawn_initialized(&OCR_KILL, deadline, "ocrLanguages", None) {
        *slot = Some(reader);
        // An exit or configuration change can race a process without a kill handle yet.
        if readiness::generation() != Ok(generation) {
            super::clear_process(&mut slot, &OCR_KILL);
        }
    }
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
