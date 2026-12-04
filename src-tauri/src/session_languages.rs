//! Replace a capture pipeline on its selected monitor while Core keeps the model loaded.
use crate::app_state::AppState;
use crate::config::{save_config, AppConfig};
use crate::config_save::update_live;
use crate::ocr::{session_engine, CoreOcr};
use crate::overlay::preparation::{Preparation, StartedSession};
use crate::sync_utils::lock_or_recover;
use meowcal_core::ocr::Engine;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};

fn running(pending: &Preparation, state: &AppState, id: u64) -> Result<StartedSession, String> {
    match pending {
        Preparation::Running(session)
            if session.session_id == id
                && state.pipeline_clock.is_session_current(id)
                && state.is_translation_running() =>
        {
            Ok(session.clone())
        }
        _ => Err("SESSION_CHANGED".into()),
    }
}

fn validate(source: &str, target: &str) -> Result<(), String> {
    let offered = |language| crate::ocr_language_packs::capability_tag(language).is_ok();
    if source == target || !offered(source) || !offered(target) {
        return Err("Unsupported translation language pair".into());
    }
    Ok(())
}

fn persist_pair(
    config: &Mutex<AppConfig>,
    source: String,
    target: String,
    persist: impl FnOnce(&AppConfig) -> Result<(), String>,
) -> Result<AppConfig, String> {
    update_live(
        config,
        |next| {
            next.source_language = source;
            next.target_language = target;
        },
        persist,
    )
}

#[tauri::command]
pub async fn change_translation_languages(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: u64,
    source_language: String,
    target_language: String,
) -> Result<StartedSession, String> {
    validate(&source_language, &target_language)?;
    let mut pending = state.session_lifecycle.control.lock().await;
    let old = running(&pending, &state, session_id)?;
    if old.source_language == source_language && old.target_language == target_language {
        return Ok(old);
    }
    let _save = state.settings_save.lock().await;
    let engine = session_engine(
        lock_or_recover(&state.config).translation.ocr.engine,
        &source_language,
    );
    let source = source_language.clone();
    // Each recognition request carries its own language. Opening this client does
    // not change the language used by the still-running capture loop.
    let ocr = tauri::async_runtime::spawn_blocking(move || match engine {
        Engine::PpOcrV6 => CoreOcr::pp_ocr(),
        Engine::Windows => CoreOcr::with_language(&source),
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())?;
    running(&pending, &state, session_id)?;
    let selection = state.current_capture_selection().ok_or("SESSION_CHANGED")?;
    selection
        .validate_start(
            &selection.monitor,
            &crate::display_monitor::available(&app)?,
        )
        .map_err(|e| e.to_string())?;

    let result = async {
        state.stop_capture().await?;
        // A capture-time topology check may have retired the selection during teardown.
        if state.current_capture_selection().as_ref() != Some(&selection) {
            return Err("SESSION_CHANGED".into());
        }
        let saving = app.clone();
        let config = tauri::async_runtime::spawn_blocking(move || {
            let state = saving.state::<AppState>();
            persist_pair(&state.config, source_language, target_language, |next| {
                save_config(&saving, next)
            })
        })
        .await
        .map_err(|e| e.to_string())??;
        let session = StartedSession {
            session_id: state.pipeline_clock.begin_session(),
            source_language: config.source_language.clone(),
            target_language: config.target_language.clone(),
            request_id: old.request_id,
        };
        app.emit("session-languages-changed", &session)
            .map_err(|e| e.to_string())?;
        *pending = Preparation::Running(session.clone());
        crate::capture_loop::launch(
            app.clone(),
            &state,
            selection,
            session.session_id,
            config,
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

    #[tokio::test]
    async fn picks_bind_to_the_running_generation_and_wait_for_its_cleanup() {
        let state = AppState::default();
        let first = state.pipeline_clock.begin_session();
        let pending = Preparation::Running(StartedSession {
            session_id: first,
            request_id: None,
            source_language: "ja-JP".into(),
            target_language: "en-US".into(),
        });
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
        initial.translation.foundry_local.model = Some("fixture".into());
        let live = Mutex::new(initial.clone());
        let save = |result: Result<(), String>| {
            persist_pair(&live, "fr-FR".into(), "de-DE".into(), |next| {
                assert_eq!(
                    (&*next.source_language, &*next.target_language),
                    ("fr-FR", "de-DE")
                );
                assert_eq!(
                    next.translation.foundry_local.model.as_deref(),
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
            reloaded.translation.foundry_local.model.as_deref(),
            Some("fixture")
        );
    }

    #[test]
    fn only_distinct_supported_languages_may_replace_the_running_pair() {
        assert!(validate("auto", "en-US").is_err());
        assert!(validate("ja-JP", "ja-JP").is_err());
        assert!(validate("zh-TW", "ko-KR").is_ok());
    }
}
