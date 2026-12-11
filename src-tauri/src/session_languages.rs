//! Replace a capture pipeline on its selected monitor while Core keeps the model loaded.
use crate::active_session::{ActiveSession, StartedSession};
use crate::app_state::AppState;
use crate::config::{save_config, AppConfig};
use crate::config_save::update_live;
use crate::language_catalog::{self, Catalog, Language};
use crate::ocr::SessionReader;
use crate::overlay::preparation::Preparation;
use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "code", content = "detail", rename_all = "SCREAMING_SNAKE_CASE")]
pub enum LanguageChangeError {
    SessionChanged,
    InvalidLanguagePair,
    OcrUnavailable(String),
    DisplayUnavailable(String),
    CaptureStopFailed(String),
    LanguageSaveFailed(String),
    LanguageNotifyFailed(String),
}
use LanguageChangeError::*;

fn running<'a>(
    pending: &'a Preparation,
    state: &AppState,
    id: u64,
) -> Result<&'a ActiveSession, LanguageChangeError> {
    match pending {
        Preparation::Running(session)
            if session.session_id == id
                && state.pipeline_clock.is_session_current(id)
                && state.is_translation_running() =>
        {
            Ok(session)
        }
        _ => Err(SessionChanged),
    }
}

fn validate<'a>(
    catalog: &'a Catalog,
    source: &str,
    target: &str,
) -> Result<&'a Language, LanguageChangeError> {
    let source = catalog
        .resolve(source)
        .filter(|l| l.can_read)
        .ok_or(InvalidLanguagePair)?;
    let target = catalog
        .resolve(target)
        .filter(|l| l.translation)
        .ok_or(InvalidLanguagePair)?;
    if source.tag == target.tag {
        return Err(InvalidLanguagePair);
    }
    Ok(source)
}

pub(crate) async fn reader_for_start(config: &AppConfig) -> Result<SessionReader<'static>, String> {
    #[cfg(feature = "ocr-reader-eval")]
    if std::env::var_os("MEOWCAL_EVAL_READER").is_some() {
        return Ok(SessionReader::Evaluation);
    }
    let source = validate(
        language_catalog::get().await?,
        &config.source_language,
        &config.target_language,
    )
    .map_err(|_| "INVALID_LANGUAGE_PAIR".to_owned())?;
    SessionReader::for_language(config.translation.ocr.engine, source)
}

fn persist_pair(
    config: &Mutex<AppConfig>,
    source: String,
    target: String,
    persist: impl FnOnce(&AppConfig) -> Result<(), String>,
) -> Result<(), String> {
    update_live(
        config,
        |next| {
            next.source_language = source;
            next.target_language = target;
        },
        persist,
    )
    .map(|_| ())
}

#[tauri::command]
pub async fn change_translation_languages(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: u64,
    source_language: String,
    target_language: String,
) -> Result<StartedSession, LanguageChangeError> {
    let catalog = language_catalog::get().await.map_err(OcrUnavailable)?;
    let source = validate(catalog, &source_language, &target_language)?;
    let mut pending = state.session_lifecycle.control.lock().await;
    let old = running(&pending, &state, session_id)?;
    let previous = old.info();
    if catalog.same_language(&previous.source_language, &source_language)
        && catalog.same_language(&previous.target_language, &target_language)
    {
        return Ok(previous);
    }
    let _save = state.settings_save.lock().await;
    let config = old.with_languages(source_language.clone(), target_language.clone());
    let reader = SessionReader::for_language(config.translation.ocr.engine, source)
        .map_err(OcrUnavailable)?;
    // Each recognition request carries its own language. Opening this client does
    // not change the language used by the still-running capture loop.
    let ocr = tauri::async_runtime::spawn_blocking(move || reader.open())
        .await
        .map_err(|e| OcrUnavailable(e.to_string()))?
        .map_err(|e| OcrUnavailable(e.to_string()))?;
    running(&pending, &state, session_id)?;
    let selection = state.current_capture_selection().ok_or(SessionChanged)?;
    selection
        .validate_start(
            &selection.monitor,
            &crate::display_monitor::available(&app).map_err(DisplayUnavailable)?,
        )
        .map_err(|e| DisplayUnavailable(e.to_string()))?;

    let result = async {
        state.stop_capture().await.map_err(CaptureStopFailed)?;
        // A capture-time topology check may have retired the selection during teardown.
        if state.current_capture_selection().as_ref() != Some(&selection) {
            return Err(SessionChanged);
        }
        let saving = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let state = saving.state::<AppState>();
            persist_pair(&state.config, source_language, target_language, |next| {
                save_config(&saving, next)
            })
        })
        .await
        .map_err(|e| LanguageSaveFailed(e.to_string()))?
        .map_err(LanguageSaveFailed)?;
        let active = ActiveSession::new(
            state.pipeline_clock.begin_session(),
            previous.request_id,
            config.clone(),
        );
        let session = active.info();
        app.emit("session-languages-changed", &session)
            .map_err(|e| LanguageNotifyFailed(e.to_string()))?;
        *pending = Preparation::Running(active);
        crate::capture_loop::launch(
            app.clone(),
            &state,
            selection,
            session.session_id,
            config,
            reader,
            Some(ocr),
        );
        Ok(session)
    }
    .await;
    if result.is_err() {
        // Restore replays the invalidated session as interrupted. Stop remains retryable.
        let _ = app.emit(
            "translation-interrupted",
            serde_json::json!({"sessionId": session_id}),
        );
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync_utils::lock_or_recover;
    use meowcal_core::ocr::Engine;

    #[tokio::test]
    async fn picks_bind_to_the_running_generation_and_wait_for_its_cleanup() {
        let state = AppState::default();
        let first = state.pipeline_clock.begin_session();
        let pending = Preparation::Running(ActiveSession::new(first, None, AppConfig::default()));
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

    #[test]
    fn pair_save_preserves_model_and_publishes_only_after_disk_accepts_both_languages() {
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
        assert_eq!(
            lock_or_recover(&live).source_language,
            initial.source_language
        );
        save(Ok(())).unwrap();
        assert_eq!(lock_or_recover(&live).target_language, "de-DE");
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
        let active = ActiveSession::new(9, None, start.clone());
        let mut home = start.clone();
        home.capture_interval_ms += 100;
        home.translation.ocr.engine = Engine::PpOcrV6;
        home.translation.enable_context_aware = !start.translation.enable_context_aware;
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
        let payload =
            serde_json::to_value(ActiveSession::new(10, None, replacement).info()).unwrap();
        assert_eq!(payload["ocrEngine"], "windows");
        assert!(payload.get("translation").is_none());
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
        assert!(!source.embedded);
        assert_eq!(source.windows_tag.as_deref(), Some("en-US"));
        assert!(validate(&catalog, "ja", "en-US").is_err());
        assert!(validate(&catalog, "id", "ja").is_err());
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
            assert_eq!(
                reader_for_start(&config).await.unwrap(),
                SessionReader::Embedded
            );
            assert_eq!(std::fs::read(&path).unwrap(), bytes);
        }
    }
}
