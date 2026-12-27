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
    directx_layout: bool,
) -> Result<OcrRecognizeResult, String> {
    let timeout = Duration::from_millis(params.timeout_ms.min(30_000) + 2_000);
    let request = frame_request(params, payload, directx_layout)?;
    call_async(&OCR, "ocrRecognizeBgra", request, timeout, None, false).await
}

fn frame_request(
    params: OcrRecognizeParams,
    payload: Vec<u8>,
    directx_layout: bool,
) -> Result<Request, String> {
    let eligible = directx_layout
        && params.engine == meowcal_core::ocr::Engine::PpOcrV6
        && params.recognizer.is_none()
        && matches!(params.max_threads, Some(2 | 4))
        && meowcal_core::protocol::directx_frame(params.width, params.height);
    let mut request = Request::ocr(params, payload)?;
    request.directx_layout = eligible;
    Ok(request)
}

/// Recheck the reader and the current translation state after queueing.
/// Older Core versions reject unknown frame fields.
pub(super) fn route(mut request: Request, process: &super::Transport) -> Request {
    if !process.subtitle_areas && !request.payload.is_empty() {
        if let Some(params) = request.params.as_object_mut() {
            params.remove("subtitleArea");
        }
    }
    if request.directx_layout
        && process.directx_detector
        && !process.cpu_only
        && !super::recovery::cpu_locked()
        && !super::recovering()
        && super::cached_status().is_some_and(|s| {
            // Automatic CPU translation shares two threads with the reader.
            // A manual CPU choice or a safety lock always wins over opt-in.
            s.ready
                && !s.cpu_locked
                && matches!(
                    (
                        s.acceleration.as_deref(),
                        request.params["maxThreads"].as_u64()
                    ),
                    (Some("gpu"), Some(4)) | (Some("cpu"), Some(2))
                )
        })
    {
        request.params["directxLayout"] = true.into();
    }
    request
}

#[cfg(test)]
#[test]
fn only_negotiated_readers_receive_subtitle_areas() -> Result<(), String> {
    let params = OcrRecognizeParams {
        engine: meowcal_core::ocr::Engine::PpOcrV6,
        subtitle_area: Some(17),
        width: 1024,
        height: 150,
        stride: 4096,
        timeout_ms: 1000,
        ..Default::default()
    };
    for capable in [false, true] {
        let mut process = super::transport::tests::fixture("layout")?;
        super::HelloResult {
            version: super::CORE_VERSION.into(),
            api: super::API_VERSION,
            capabilities: capable
                .then(|| meowcal_core::protocol::SUBTITLE_AREA.into())
                .into_iter()
                .collect(),
        }
        .configure(&mut process);
        let request = frame_request(params.clone(), vec![7; 4096 * 150], false)?;
        let sent = process
            .request(
                "ocrRecognizeBgra",
                request,
                Duration::from_secs(5),
                None,
                None,
            )
            .map_err(|error| format!("{error:?}"))?;
        assert_eq!(sent.get("subtitleArea"), capable.then_some(&json!(17)));
    }
    Ok(())
}

#[cfg(test)]
#[test]
fn directx_requires_a_capable_reader_and_a_matching_ready_translation_budget() -> Result<(), String>
{
    use crate::core_client::{
        readiness, readiness_tests::ready_test_status, tests::hold_readiness,
        transport::tests::fixture, HelloResult, OcrRecognizeParams,
    };
    let _readiness = hold_readiness();
    let previous = readiness::CACHE.lock().unwrap().status.take();
    for (capable, cpu, layout, backend, threads, ready, locked, enabled) in [
        (false, false, true, "gpu", 4, true, false, false),
        (true, false, true, "gpu", 4, true, false, true),
        (true, false, true, "gpu", 2, true, false, false),
        (true, false, true, "cpu", 4, true, false, false),
        (true, false, false, "gpu", 4, true, false, false),
        (true, true, true, "gpu", 4, true, false, false),
        (true, false, true, "cpu", 2, true, false, true),
        (true, false, true, "cpu", 2, true, true, false),
        (true, true, true, "cpu", 2, true, false, false),
        (true, false, true, "cpu", 2, false, false, false),
        (true, false, true, "npu", 2, true, false, false),
        (true, false, true, "gpu", 4, false, false, false),
        (true, false, true, "gpu", 4, true, true, false),
    ] {
        let mut process = fixture("layout")?;
        process.cpu_only = cpu;
        let hello = HelloResult {
            version: super::CORE_VERSION.into(),
            api: super::API_VERSION,
            capabilities: if capable {
                vec![meowcal_core::protocol::DIRECTX_DETECTOR.into()]
            } else {
                // The pre-switch preview must also stay on the CPU.
                vec!["ocrLayoutDirectX".into()]
            },
        };
        hello.configure(&mut process);
        let params = OcrRecognizeParams {
            engine: meowcal_core::ocr::Engine::PpOcrV6,
            max_threads: Some(threads),
            width: 1024,
            height: 150,
            stride: 4096,
            timeout_ms: 1000,
            ..Default::default()
        };
        let request = frame_request(params, vec![7; 4096 * 150], layout)?;
        let mut expected = request.params.clone();
        if enabled {
            expected["directxLayout"] = true.into();
        }
        readiness::CACHE.lock().unwrap().status = Some(super::CoreStatus {
            ready,
            cpu_locked: locked,
            acceleration: Some(backend.to_owned()),
            ..ready_test_status()
        });
        let actual = process.request(
            "ocrRecognizeBgra",
            request,
            Duration::from_secs(5),
            None,
            None,
        );
        readiness::CACHE.lock().unwrap().status = previous.clone();
        assert_eq!(actual.map_err(|e| format!("{e:?}"))?, expected);
    }
    Ok(())
}
