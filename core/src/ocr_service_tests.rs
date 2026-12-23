use super::*;

fn frame(width: u32, stride: u32) -> Frame {
    Frame {
        engine: Engine::Windows,
        language: None,
        recognizer: None,
        max_threads: None,
        width,
        height: 1,
        stride,
        timeout_ms: 1000,
    }
}

#[test]
fn validates_frame_before_starting_native_work() {
    assert!(frame(1, 4).validate(4).is_ok());
    assert_eq!(frame(1, 4).validate(3).unwrap_err().code, "INVALID_IMAGE");
    assert_eq!(frame(1, 8).validate(8).unwrap_err().code, "INVALID_IMAGE");
    let mut invalid = frame(1, 4);
    invalid.timeout_ms = 0;
    assert_eq!(invalid.validate(4).unwrap_err().code, "INVALID_PARAMS");
}

#[test]
fn header_validation_accepts_maximum_and_rejects_length_overflow() {
    let params = serde_json::json!({"width":4096,"height":4096,"stride":16384,"timeoutMs":30000});
    let params = params.as_object().unwrap();
    assert_eq!(
        validate_frame(params, 64 * 1024 * 1024).unwrap(),
        crate::ocr::MAX_FRAME_BYTES
    );
    assert_eq!(
        validate_frame(params, u64::MAX).unwrap_err().code,
        "INVALID_IMAGE"
    );
}

#[cfg(windows)]
#[tokio::test]
async fn initialization_recognition_and_language_changes_share_one_worker() {
    let service = OcrService::default();
    let initialized = service
        .dispatch(
            "ocrInitialize",
            serde_json::json!({"language":null}).as_object().unwrap(),
            Vec::new(),
        )
        .await
        .unwrap();
    assert!(service
        .worker
        .lock()
        .unwrap()
        .windows
        .as_ref()
        .unwrap()
        .requested_language
        .is_none());
    let parameters =
        serde_json::json!({"language":null,"width":100,"height":80,"stride":400,"timeoutMs":5000});
    let result = service
        .dispatch(
            "ocrRecognizeBgra",
            parameters.as_object().unwrap(),
            vec![255; 32000],
        )
        .await
        .unwrap();
    assert_eq!(result["frameWidth"], 100.0);
    assert!(result["text"].as_str().unwrap().trim().is_empty());
    {
        let worker = service.worker.lock().unwrap();
        let cached = worker.windows.as_ref().unwrap();
        assert!(cached.requested_language.is_none());
        assert_eq!(
            cached.engine.language().unwrap(),
            initialized["resolvedLanguage"].as_str().unwrap()
        );
    }
    let languages = NativeOcr::available_languages().unwrap();
    let language = languages
        .iter()
        .find(|tag| Some(tag.as_str()) != initialized["resolvedLanguage"].as_str())
        .unwrap_or(&languages[0])
        .clone();
    let explicit = serde_json::json!({"language":language});
    let switched = service
        .dispatch("ocrInitialize", explicit.as_object().unwrap(), Vec::new())
        .await
        .unwrap();
    assert_eq!(switched["resolvedLanguage"], language);
    assert_eq!(
        service
            .worker
            .lock()
            .unwrap()
            .windows
            .as_ref()
            .unwrap()
            .requested_language
            .as_deref(),
        Some(language.as_str())
    );
    let unavailable = service
        .dispatch(
            "ocrInitialize",
            serde_json::json!({"language":"zz-ZZ"}).as_object().unwrap(),
            Vec::new(),
        )
        .await
        .unwrap_err();
    assert_eq!(unavailable.code, "OCR_LANGUAGE_UNAVAILABLE");
    assert!(service.worker.lock().unwrap().windows.is_none());
    let mut parameters = parameters;
    parameters["language"] = serde_json::json!(language);
    assert!(service
        .dispatch(
            "ocrRecognizeBgra",
            parameters.as_object().unwrap(),
            vec![255; 32000]
        )
        .await
        .is_ok());
    assert_eq!(
        service
            .worker
            .lock()
            .unwrap()
            .windows
            .as_ref()
            .unwrap()
            .requested_language
            .as_deref(),
        Some(language.as_str())
    );
}

#[tokio::test]
async fn timed_out_worker_cannot_accept_another_operation_or_restore_cache() {
    let service = OcrService::default();
    let (entered, started) = tokio::sync::oneshot::channel();
    let (release, blocked) = std::sync::mpsc::channel();
    let operation = service.bounded_worker(Duration::from_millis(50), move |_worker| {
        #[cfg(windows)]
        _worker.windows(None)?;
        let _ = entered.send(());
        let _ = blocked.recv();
        Ok(serde_json::json!({}))
    });
    // The worker stays occupied until the caller has given up on it.
    let result = operation.await;
    let _ = started.await;
    let _ = release.send(());
    assert_eq!(result.unwrap_err().code, "OCR_TIMEOUT");
    assert_eq!(
        service
            .dispatch("ocrLanguages", &Map::new(), Vec::new())
            .await
            .unwrap_err()
            .code,
        "OCR_PROCESS_UNUSABLE"
    );
    let worker = Arc::clone(&service.worker);
    assert!(
        tokio::task::spawn_blocking(move || worker.lock().unwrap().windows.is_none())
            .await
            .unwrap()
    );
}

#[cfg(not(windows))]
#[tokio::test]
async fn native_ocr_is_explicitly_unsupported_without_poisoning_the_worker() {
    let service = OcrService::default();
    for (method, params, bytes) in [
        ("ocrLanguages", serde_json::json!({}), Vec::new()),
        (
            "ocrInitialize",
            serde_json::json!({"language":null}),
            Vec::new(),
        ),
        (
            "ocrRecognizeBgra",
            serde_json::json!({"width":1,"height":1,"stride":4,"timeoutMs":1000}),
            vec![255; 4],
        ),
        ("ocrLanguages", serde_json::json!({}), Vec::new()),
    ] {
        let error = service
            .dispatch(method, params.as_object().unwrap(), bytes)
            .await
            .unwrap_err();
        assert_eq!(error.code, "OCR_UNSUPPORTED_PLATFORM");
        assert!(error.message.contains("Windows"));
        assert!(service.worker.lock().unwrap().windows.is_none());
    }
}

// The paused clock stands still while a blocking task runs, so a machine that is slow
// to start the worker cannot turn its panic into a timeout.
#[tokio::test(start_paused = true)]
async fn worker_panic_permanently_invalidates_the_session() {
    let service = OcrService::default();
    let error = service
        .bounded_worker(Duration::from_secs(1), |_| {
            panic!("simulated native worker failure")
        })
        .await
        .unwrap_err();
    assert_eq!(error.code, "OCR_PROCESS_UNUSABLE");
    assert_eq!(
        service
            .dispatch("ocrLanguages", &Map::new(), Vec::new())
            .await
            .unwrap_err()
            .code,
        "OCR_PROCESS_UNUSABLE"
    );
}

#[test]
fn only_windows_ocr_gets_a_grace_second_beyond_the_frame_timeout() {
    let windows = frame(1, 4);
    let mut pp_ocr = frame(1, 4);
    pp_ocr.engine = Engine::PpOcrV6;
    assert_eq!(windows.worker_deadline(), Duration::from_millis(2000));
    assert_eq!(pp_ocr.worker_deadline(), Duration::from_millis(1000));
}

#[cfg(feature = "ppocr")]
#[tokio::test]
async fn pp_ocr_initializes_and_reads_without_a_language() {
    let service = OcrService::default();
    let initialized = service
        .dispatch(
            "ocrInitialize",
            serde_json::json!({"engine":"ppOcrV6"}).as_object().unwrap(),
            Vec::new(),
        )
        .await
        .unwrap();
    assert_eq!(
        initialized,
        serde_json::json!({"engine":"ppOcrV6","resolvedLanguage":null})
    );
    let parameters = serde_json::json!({
        "engine":"ppOcrV6","width":100,"height":80,"stride":400,"timeoutMs":5000
    });
    let result = service
        .dispatch(
            "ocrRecognizeBgra",
            parameters.as_object().unwrap(),
            vec![255; 32000],
        )
        .await
        .unwrap();
    assert_eq!(result["frameWidth"], 100.0);
    assert!(result["lines"].as_array().unwrap().is_empty());
    let worker = service.worker.lock().unwrap();
    assert!(worker.pp_ocr.is_some() && worker.windows.is_none());
}

#[tokio::test]
async fn pp_ocr_rejects_a_language_and_unknown_engines_are_invalid() {
    let service = OcrService::default();
    for params in [
        serde_json::json!({"engine":"ppOcrV6","language":"zh-CN"}),
        serde_json::json!({"engine":"tesseract"}),
    ] {
        let error = service
            .dispatch("ocrInitialize", params.as_object().unwrap(), Vec::new())
            .await
            .unwrap_err();
        assert_eq!(error.code, "INVALID_PARAMS");
    }
    let mut pp_ocr = frame(1, 4);
    pp_ocr.engine = Engine::PpOcrV6;
    pp_ocr.language = Some("en".into());
    assert_eq!(pp_ocr.validate(4).unwrap_err().code, "INVALID_PARAMS");
}

#[tokio::test]
async fn max_threads_is_bounded_and_only_for_pp_ocr() {
    let service = OcrService::default();
    for params in [
        serde_json::json!({"engine":"windows","maxThreads":2}),
        serde_json::json!({"engine":"ppOcrV6","maxThreads":0}),
        serde_json::json!({"engine":"ppOcrV6","maxThreads":5}),
    ] {
        let error = service
            .dispatch("ocrInitialize", params.as_object().unwrap(), Vec::new())
            .await
            .unwrap_err();
        assert_eq!(error.code, "INVALID_PARAMS", "{params}");
    }
    let mut windows = frame(1, 4);
    windows.max_threads = Some(2);
    assert_eq!(windows.validate(4).unwrap_err().code, "INVALID_PARAMS");
}

#[cfg(feature = "ppocr")]
async fn read_blank_with_pp_ocr(service: &OcrService, max_threads: Option<u8>) {
    let mut parameters = serde_json::json!({
        "engine":"ppOcrV6","width":100,"height":80,"stride":400,"timeoutMs":5000
    });
    if let Some(limit) = max_threads {
        parameters["maxThreads"] = limit.into();
    }
    service
        .dispatch(
            "ocrRecognizeBgra",
            parameters.as_object().unwrap(),
            vec![255; 32000],
        )
        .await
        .unwrap();
}

#[cfg(feature = "ppocr")]
#[tokio::test]
async fn each_pp_ocr_request_sets_its_thread_limit() {
    let service = OcrService::default();
    service
        .dispatch(
            "ocrInitialize",
            serde_json::json!({"engine":"ppOcrV6","maxThreads":2})
                .as_object()
                .unwrap(),
            Vec::new(),
        )
        .await
        .unwrap();
    let threads = || {
        service
            .worker
            .lock()
            .unwrap()
            .pp_ocr
            .as_ref()
            .unwrap()
            .threads()
    };
    assert_eq!(threads(), 2);
    read_blank_with_pp_ocr(&service, Some(1)).await;
    assert_eq!(threads(), 1);
    read_blank_with_pp_ocr(&service, None).await;
    let default = std::thread::available_parallelism()
        .map_or(1, |count| count.get() / 3)
        .clamp(1, crate::ocr::PP_OCR_MAX_THREADS);
    assert_eq!(threads(), default);
}

#[cfg(all(feature = "ppocr", windows, target_arch = "x86_64"))]
#[test]
fn directx_opt_in_requires_sub1_and_respects_cpu_recovery() {
    for (client, force_cpu, env, allowed) in [
        ("sub1", false, None, false),
        ("sub1", false, Some("0"), false),
        ("sub1", false, Some("true"), false),
        ("sub2", false, Some("1"), false),
        ("sub1", true, Some("1"), false),
        ("sub1", false, Some("1"), true),
    ] {
        let mut service = OcrService::default();
        service.select_detector(client, force_cpu, env.map(std::ffi::OsStr::new));
        let mut worker = service.worker.lock().unwrap();
        assert_eq!(worker.directx.is_some(), allowed);
        worker.clear();
        assert!(worker.directx.is_none());
    }
}
