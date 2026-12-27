use super::*;
use crate::sync_utils::lock_or_recover;
use meowcal_core::ocr::Engine;

#[tokio::test]
async fn only_the_matching_start_can_take_a_device_and_failure_is_optional() {
    use crate::capture_target::{CaptureMonitor, CaptureSelection};
    use crate::config::CaptureRegion;
    let mut pending = Preparation::Warming {
        id: "new".into(),
        selected: CaptureSelection {
            monitor: CaptureMonitor {
                device_id: "external".into(),
                bounds: CaptureRegion::new(0, 0, 800, 600),
                scale_factor: 1.0,
            },
            region: CaptureRegion::new(4, 5, 80, 40),
        },
        since: std::time::Instant::now(),
        device: Some(crate::capture::DeviceWarmup::failed()),
    };
    assert!(take_warmup(&mut pending, None).is_none());
    assert!(take_warmup(&mut pending, Some("stale")).is_none());
    let warmup = take_warmup(&mut pending, Some("new")).unwrap();
    assert!(take_warmup(&mut pending, Some("new")).is_none());
    assert!(warmup.finish().await.is_none());
}

#[tokio::test]
async fn picks_bind_to_the_running_generation_and_wait_for_its_cleanup() {
    let state = AppState::default();
    let first = state.pipeline_clock.begin_session();
    let pending = Preparation::Running(ActiveSession::new(
        first,
        None,
        AppConfig::default(),
        crate::ocr::ReaderStatus::fixture(),
    ));
    *lock_or_recover(&state.is_running) = true;
    assert!(running(&pending, &state, first).is_ok());
    assert!(running(&Preparation::Idle, &state, first).is_err());
    let (tx, mut rx) = tokio::sync::watch::channel(false);
    *lock_or_recover(&state.stop_signal) = Some(tx);
    let (finished, done) = tokio::sync::oneshot::channel();
    state.session_lifecycle.monitor(tokio::spawn(async move {
        rx.changed().await.unwrap();
        finished.send(()).unwrap();
    }));
    let _lock = state.session_lifecycle.control.lock().await;
    state.stop_capture().await.unwrap();
    done.await.unwrap();
    assert!(running(&pending, &state, first).is_err());
    state.pipeline_clock.begin_session();
    assert!(running(&pending, &state, first).is_err());
}

#[tokio::test]
async fn reload_after_an_interrupted_language_change_replays_the_session() {
    use crate::capture_target::{CaptureMonitor, CaptureSelection};
    use crate::config::CaptureRegion;

    let state = AppState::default();
    let monitor = CaptureMonitor {
        device_id: "screen".into(),
        bounds: CaptureRegion::new(0, 0, 800, 600),
        scale_factor: 1.0,
    };
    state.begin_areas(CaptureSelection::whole(monitor).unwrap(), &[], &[], false);
    let id = state.pipeline_clock.begin_session();
    let mut pending = state.session_lifecycle.control.lock().await;
    *pending = Preparation::Running(ActiveSession::new(
        id,
        None,
        AppConfig::default(),
        crate::ocr::ReaderStatus::fixture(),
    ));

    state.stop_capture().await.unwrap();
    drop(pending);

    let pending = state.session_lifecycle.control.lock().await;
    let snapshot = pending
        .replay(&state, crate::core_client::RecoveryStatus::Ready)
        .unwrap();
    assert_eq!(snapshot["event"], "overlay-session-started");
    assert_eq!(snapshot["payload"]["sessionId"], id);
    assert_eq!(snapshot["interrupted"], true);
}

#[test]
fn a_pair_that_cannot_be_written_stays_in_use_and_the_next_save_writes_it() {
    use crate::config_save::{save_to, Provenance};
    let folder = std::env::temp_dir().join(format!("meowcal-pair-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&folder).unwrap();
    let folder = scopeguard::guard(folder, |dir| {
        let _ = std::fs::remove_dir_all(dir);
    });
    let path = folder.join("config.json");
    let mut initial = AppConfig::default();
    initial.translation.local_engine.model = Some("fixture".into());
    let live = Mutex::new(initial.clone());
    let save = |result: Result<(), String>| {
        persist_pair(&live, "fr-FR".into(), "de-DE".into(), |next| {
            assert_eq!(
                (&*next.source_language, &*next.target_language),
                ("fr-FR", "de-DE")
            );
            assert_eq!(
                next.translation.local_engine.model.as_deref(),
                Some("fixture")
            );
            result?;
            save_to(&path, next, Provenance::Authoritative)
        })
    };
    assert!(save(Err("disk full".into())).is_err());
    assert!(!path.exists());
    {
        let live = lock_or_recover(&live);
        assert_eq!(
            (&*live.source_language, &*live.target_language),
            ("fr-FR", "de-DE")
        );
    }
    save(Ok(())).unwrap();
    let (reloaded, _) = crate::config_store::load_durable(&path);
    assert_eq!(
        (
            reloaded.source_language.as_str(),
            reloaded.target_language.as_str()
        ),
        ("fr-FR", "de-DE")
    );
    assert_eq!(
        reloaded.translation.local_engine.model.as_deref(),
        Some("fixture")
    );
}

#[test]
fn later_home_settings_stay_on_disk_and_out_of_the_replacement_capture() {
    let mut start = AppConfig::default();
    start.translation.ocr.engine = Engine::Windows;
    let active = ActiveSession::new(9, None, start.clone(), crate::ocr::ReaderStatus::fixture());
    let mut home = start.clone();
    home.capture_interval_ms += 100;
    home.translation.ocr.engine = Engine::PpOcrV6;
    home.translation.keep_names = !start.translation.keep_names;
    home.translation.translate_all_ocr_text = !start.translation.translate_all_ocr_text;
    let live = Mutex::new(home.clone());
    let source = "fr-FR".to_string();
    let target = "de-DE".to_string();
    let replacement = active.with_languages(source.clone(), target.clone());
    persist_pair(&live, source.clone(), target.clone(), |_| Ok(())).unwrap();
    for config in [&mut home, &mut start] {
        config.source_language.clone_from(&source);
        config.target_language.clone_from(&target);
    }
    assert_eq!(
        serde_json::to_value(&*lock_or_recover(&live)).unwrap(),
        serde_json::to_value(home).unwrap()
    );
    assert_eq!(
        serde_json::to_value(&replacement).unwrap(),
        serde_json::to_value(start).unwrap()
    );
    let payload = serde_json::to_value(
        ActiveSession::new(10, None, replacement, crate::ocr::ReaderStatus::fixture()).info(),
    )
    .unwrap();
    assert_eq!(payload["ocrEngine"], "windows");
    assert!(payload.get("translation").is_none());
}

#[test]
fn home_learns_whether_the_new_pair_is_in_the_file() {
    let session = ActiveSession::new(
        4,
        None,
        AppConfig::default(),
        crate::ocr::ReaderStatus::fixture(),
    )
    .info();
    for saved in [true, false] {
        let mut expected = serde_json::to_value(&session).unwrap();
        expected["saved"] = saved.into();
        let sent = LanguagesChanged {
            session: &session,
            saved,
        };
        assert_eq!(serde_json::to_value(sent).unwrap(), expected);
    }
}

#[test]
fn change_errors_publish_stable_codes_and_optional_detail() {
    use serde_json::json;
    for (error, code) in [
        (SessionChanged, "SESSION_CHANGED"),
        (InvalidLanguagePair, "INVALID_LANGUAGE_PAIR"),
        (OcrUnavailable("pack".into()), "OCR_UNAVAILABLE"),
        (DisplayUnavailable("display".into()), "DISPLAY_UNAVAILABLE"),
        (CaptureStopFailed("stop".into()), "CAPTURE_STOP_FAILED"),
        (LanguageSaveFailed("disk".into()), "LANGUAGE_SAVE_FAILED"),
        (
            LanguageNotifyFailed("window".into()),
            "LANGUAGE_NOTIFY_FAILED",
        ),
    ] {
        assert_eq!(serde_json::to_value(error).unwrap()["code"], code);
    }
    assert_eq!(
        serde_json::to_value(OcrUnavailable("pack".into())).unwrap(),
        json!({"code":"OCR_UNAVAILABLE","detail":"pack"})
    );
}

#[test]
fn only_distinct_supported_languages_may_replace_the_running_pair() {
    assert!(validate(language_catalog::fixture(), "auto", "en-US").is_err());
    assert!(validate(language_catalog::fixture(), "ja-JP", "ja-JP").is_err());
    assert!(validate(language_catalog::fixture(), "zh-TW", "ko-KR").is_ok());
}
#[test]
fn validation_resolves_aliases_and_checks_each_side_independently() {
    let mut reply = meowcal_core::language_catalog::reply();
    let entries = reply["languages"].as_array_mut().unwrap();
    let entry = entries.iter_mut().find(|e| e["tag"] == "en").unwrap();
    entry["translation"] = false.into();
    entry["readers"][0]["evidence"] = "candidate".into();
    entry["readers"][1]["evidence"] = "admitted".into();
    let catalog: Catalog = serde_json::from_value(reply.clone()).unwrap();
    let source = validate(&catalog, " EN-us ", "id").unwrap();
    assert!(
        matches!(&source.readers[..], [language_catalog::AdmittedReader { reader: language_catalog::Reader::Windows {tag}, .. }] if tag == "en-US")
    );
    assert!(validate(&catalog, "ja", "en-US").is_err());
    assert!(validate(&catalog, "bn", "ja").is_err());
    assert!(validate(&catalog, "zh-TW", "zh-Hant").is_err());
    assert!(validate(language_catalog::fixture(), "en-US", "en").is_err());
    let english = reply["languages"]
        .as_array_mut()
        .unwrap()
        .iter_mut()
        .find(|e| e["tag"] == "en")
        .unwrap();
    english["readers"][1]["evidence"] = "candidate".into();
    assert!(validate(&serde_json::from_value(reply).unwrap(), "en", "ja").is_err());
}

#[tokio::test]
async fn start_accepts_released_and_held_back_stored_targets_without_rewriting_tags() {
    let root = std::env::temp_dir().join(format!("meowcal-v015-{}", uuid::Uuid::new_v4()));
    std::fs::create_dir(&root).unwrap();
    let root = scopeguard::guard(root, |dir| {
        let _ = std::fs::remove_dir_all(dir);
    });
    let path = root.join("config.json");
    language_catalog::fixture();
    for target in ["en-US", "mn", "kk"] {
        let bytes = serde_json::to_vec(&serde_json::json!({
            "sourceLanguage": "zh-CN", "targetLanguage": target, "captureIntervalMs": 250
        }))
        .unwrap();
        std::fs::write(&path, &bytes).unwrap();
        let (config, recovery) = crate::config_store::load_durable(&path);
        assert!(matches!(recovery, crate::config_store::Recovery::None));
        assert_eq!(
            (&*config.source_language, &*config.target_language),
            ("zh-CN", target)
        );
        assert!(reader_for_start(&config).await.is_ok());
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
    }
}
