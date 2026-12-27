//! Replace a capture pipeline on its selected monitor while Core keeps the model loaded.
use crate::active_session::{ActiveSession, StartedSession};
use crate::app_state::AppState;
use crate::config::{save_config, AppConfig};
use crate::config_save::apply_live;
use crate::language_catalog::{self, Catalog, Language};
use crate::ocr::ReaderPlan;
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

/// What `session-languages-changed` carries.
#[derive(Serialize)]
struct LanguagesChanged<'a> {
    #[serde(flatten)]
    session: &'a StartedSession,
    /// False while the new pair is in use but not in the settings file.
    saved: bool,
}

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

pub(crate) async fn reader_for_start(config: &AppConfig) -> Result<ReaderPlan<'static>, String> {
    #[cfg(feature = "ocr-reader-eval")]
    if std::env::var_os("MEOWCAL_EVAL_READER").is_some() {
        return Ok(ReaderPlan::evaluation());
    }
    let source = validate(
        language_catalog::get().await?,
        &config.source_language,
        &config.target_language,
    )
    .map_err(|_| "INVALID_LANGUAGE_PAIR".to_owned())?;
    Ok(ReaderPlan::for_language(&config.translation, source))
}

pub(crate) async fn start(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: Option<String>,
    shortcut_monitor: Option<crate::capture_target::CaptureMonitor>,
    areas: Option<crate::capture_target::StartAreas>,
) -> Result<(), crate::overlay::preparation::StartError> {
    let id = request_id.as_deref();
    let mut stop = state.session_lifecycle.stop_requests();
    let mut preparation = state
        .session_lifecycle
        .lock_for_start(id, &state.startup_gate)
        .await?;
    let config = crate::sync_utils::lock_or_recover(&state.config).clone();
    // Both waits hold the transition lock, which Stop also needs. Revalidate
    // the display after the waits, before opening the capture session.
    let opened = tokio::select! {
        biased;
        _ = stop.changed() => return Err(crate::overlay::preparation::cancelled()),
        opened = async {
            let reader = reader_for_start(&config).await?.open().await?;
            let ready = match take_warmup(&mut preparation, id) {
                Some(job) => job.finish().await,
                None => None,
            };
            Ok::<_, String>((reader, ready))
        } => opened,
    };
    let (ocr, device) = opened.inspect_err(|code| {
        if let Some(id) = id {
            preparation.publish_failure(&app, id, code);
        }
    })?;
    let selection = crate::overlay::preparation::for_capture(
        &app,
        &state,
        &mut preparation,
        id,
        shortcut_monitor,
        areas,
    )
    .await?;
    let session_id = state.pipeline_clock.begin_session();
    preparation.started(
        &app,
        &state.pipeline_clock,
        crate::active_session::ActiveSession::new(
            session_id,
            request_id,
            config.clone(),
            ocr.status.clone(),
        ),
    )?;
    crate::capture_loop::launch(app, &state, selection, session_id, config, ocr, device);
    Ok(())
}

fn take_warmup(
    pending: &mut Preparation,
    id: Option<&str>,
) -> Option<crate::capture::DeviceWarmup> {
    match pending {
        Preparation::Warming {
            id: current,
            device,
            ..
        } if Some(current.as_str()) == id => device.take(),
        _ => None,
    }
}

fn persist_pair(
    config: &Mutex<AppConfig>,
    source: String,
    target: String,
    persist: impl FnOnce(&AppConfig) -> Result<(), String>,
) -> Result<(), String> {
    apply_live(
        config,
        |next| {
            next.source_language = source;
            next.target_language = target;
        },
        persist,
    )
    .1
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
    let ocr = ReaderPlan::for_language(&config.translation, source)
        .open()
        .await
        .map_err(OcrUnavailable)?;
    running(&pending, &state, session_id)?;
    let selection = state.session_anchor().ok_or(SessionChanged)?;
    selection
        .validate_start(
            &selection.monitor,
            &crate::display_monitor::available(&app).map_err(DisplayUnavailable)?,
        )
        .map_err(|e| DisplayUnavailable(e.to_string()))?;

    let result = async {
        state.stop_capture().await.map_err(CaptureStopFailed)?;
        // A capture-time topology check may have retired the selection during teardown.
        if state.session_anchor().as_ref() != Some(&selection) {
            return Err(SessionChanged);
        }
        let saving = app.clone();
        let written = tauri::async_runtime::spawn_blocking(move || {
            let state = saving.state::<AppState>();
            persist_pair(&state.config, source_language, target_language, |next| {
                save_config(&saving, next)
            })
        })
        .await
        .map_err(|e| LanguageSaveFailed(e.to_string()))?;
        if let Err(error) = &written {
            tracing::warn!("The new languages are in use for this run but not saved: {error}");
        }
        let active = ActiveSession::new(
            state.pipeline_clock.begin_session(),
            previous.request_id,
            config.clone(),
            ocr.status.clone(),
        );
        let session = active.info();
        let changed = LanguagesChanged {
            session: &session,
            saved: written.is_ok(),
        };
        app.emit("session-languages-changed", &changed)
            .map_err(|e| LanguageNotifyFailed(e.to_string()))?;
        *pending = Preparation::Running(active);
        crate::capture_loop::launch(
            app.clone(),
            &state,
            selection,
            session.session_id,
            config,
            ocr,
            None,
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
#[path = "session_languages_tests.rs"]
mod tests;
