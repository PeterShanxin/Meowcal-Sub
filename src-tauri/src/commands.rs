use crate::app_state::AppState;
use crate::config::{save_config, AppConfig, CaptureRegion};
use crate::engine_status::{self, EngineStatusSnapshot};
use crate::event_payloads::TranslationPayload;
use crate::llm::{
    BackendInfo, FoundryLocalBackend, FoundryLocalPhase, TranslationDiagnostics,
    TranslationManager, TranslationOutcome, TranslatorBackend,
};
use crate::overlay;
use crate::selector_window::{self, SelectorSnapshot};
use crate::sync_utils::lock_or_recover;
use crate::system_info::SystemInfo;
use crate::wizard_contracts::WizardTranslationTest;
use crate::{hy_mt_installer, hy_mt_runtime};
use serde::Serialize;
use std::time::{Duration, Instant};
use tauri::{async_runtime, AppHandle, Emitter, State};
use tracing::{info, warn};

#[tauri::command]
pub fn get_system_info() -> SystemInfo {
    crate::system_info::describe()
}

#[tauri::command]
pub async fn get_ocr_languages(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    state.startup_gate.wait_until_ready().await?;
    Ok(crate::ocr_language_packs::available().await)
}

/// Install an OCR language pack via an elevated PowerShell window.
/// Triggers a UAC prompt — the user must approve the elevation.
#[tauri::command]
pub async fn install_ocr_language(app: AppHandle, language_tag: String) -> Result<(), String> {
    crate::ocr_language_packs::install(language_tag, crate::ui_language::current(&app)).await
}

// =============================================================================
// FOUNDRY LOCAL COMMANDS
// =============================================================================

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundryLocalStatus {
    pub cli_available: bool,
    pub service_running: bool,
    pub service_url: Option<String>,
    pub models: Vec<String>,
    /// Model configured in settings (None = Auto).
    pub configured_model: Option<String>,
    /// Resolved model that will be used (if available).
    pub selected_model: Option<String>,
    pub notes: String,
    /// Granular engine phase (e.g. notInstalled, notRunning, noModels, preparing, ready).
    pub phase: FoundryLocalPhase,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub probe: Option<crate::llm::FoundryProbeSnapshot>,
}

fn foundry_status_from_snapshot(snapshot: EngineStatusSnapshot) -> FoundryLocalStatus {
    FoundryLocalStatus {
        cli_available: snapshot.cli_available,
        service_running: snapshot.service_running,
        service_url: snapshot.service_url,
        models: snapshot.models,
        configured_model: snapshot.configured_model,
        selected_model: snapshot.selected_model,
        notes: snapshot.notes,
        phase: snapshot.phase,
        probe: snapshot.probe,
    }
}

/// Get the status of the local translation engine (fast, no probe)
#[tauri::command]
pub async fn get_engine_status(state: State<'_, AppState>) -> Result<FoundryLocalStatus, String> {
    let config = state.loaded_config().await?.translation.foundry_local;
    engine_status::get_status_tauri(config)
        .await
        .map(foundry_status_from_snapshot)
}

/// List available models from the local translation engine
#[tauri::command]
pub async fn list_engine_models(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    let config = state.loaded_config().await?.translation.foundry_local;
    if config.managed_runtime.is_some() {
        return Ok(config.model.clone().into_iter().collect());
    }

    let backend = FoundryLocalBackend::new(config);
    backend.refresh_service_status();
    backend.list_models().await.map_err(|e| e.to_string())
}

/// Refresh local engine status (re-detect service + fast probe)
#[tauri::command]
pub async fn refresh_engine_status(
    state: State<'_, AppState>,
) -> Result<FoundryLocalStatus, String> {
    let config = state.loaded_config().await?.translation.foundry_local;
    engine_status::refresh_status_tauri(config)
        .await
        .map(foundry_status_from_snapshot)
}

/// Prepare the local engine (attempt to start service + slow warmup probe)
#[tauri::command]
pub async fn prepare_engine(state: State<'_, AppState>) -> Result<FoundryLocalStatus, String> {
    let config = state.loaded_config().await?.translation.foundry_local;
    engine_status::prepare_tauri(config)
        .await
        .map(foundry_status_from_snapshot)
}

/// Make the local engine ready (start service if needed + keep probing until ready or timeout).
#[tauri::command]
pub async fn make_engine_ready(state: State<'_, AppState>) -> Result<FoundryLocalStatus, String> {
    let config = state.loaded_config().await?.translation.foundry_local;
    engine_status::make_ready_tauri(config)
        .await
        .map(foundry_status_from_snapshot)
}
// =============================================================================
// SETTINGS COMMANDS
// =============================================================================

/// Get the current app settings
///
/// Called from JavaScript: `const settings = await invoke('get_settings');`
#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> Result<AppConfig, String> {
    crate::settings_service::current(&state).await
}

// =============================================================================
// CAPTURE REGION COMMANDS
// =============================================================================

/// Set the screen region to capture
///
/// Called from JavaScript:
/// `await invoke('set_capture_region', { x: 100, y: 100, width: 800, height: 100, scaleFactor: 1.0 });`
#[tauri::command]
#[allow(clippy::too_many_arguments)] // Preserve the flat Tauri region payload.
pub async fn set_capture_region(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    scale_factor: f64,
    selection_id: Option<u64>,
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    info!(
        "Setting capture region: ({}, {}) {}x{}",
        x, y, width, height
    );

    state.startup_gate.wait_until_ready().await?;
    crate::display_session::set_region(
        &app,
        &state,
        CaptureRegion::new(x, y, width, height),
        scale_factor,
        selection_id,
        window.label(),
    )
    .await
}

/// Read the current valid selection.
#[tauri::command]
pub async fn get_capture_region(
    app: AppHandle,
    state: State<'_, AppState>,
    window: tauri::WebviewWindow,
) -> Result<Option<CaptureRegion>, String> {
    state.startup_gate.wait_until_ready().await?;
    crate::display_session::region_for_action(&app, &state, window.label() == "selector")
}

#[tauri::command]
pub async fn get_display_context(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<crate::display_session::DisplayContext, String> {
    state.startup_gate.wait_until_ready().await?;
    crate::display_session::context(&app, &state)
}

/// Read the most recent selector background snapshot.
#[tauri::command]
pub fn get_selector_snapshot(state: State<'_, AppState>) -> Option<SelectorSnapshot> {
    selector_window::snapshot(&state.selector_snapshot)
}

/// Close the selector without confirming.
#[tauri::command]
pub async fn close_area_selector(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    lock_or_recover(&state.capture).cancel_selection();
    selector_window::close(&app, &state.selector_snapshot)
}

// Translation commands

/// Read the running-session flag used by the Home controls.
#[tauri::command]
pub async fn is_translation_running(state: State<'_, AppState>) -> Result<bool, String> {
    let _control = state.session_lifecycle.control.lock().await;
    Ok(state.is_translation_running())
}

/// List translation backends and their readiness
#[tauri::command]
pub async fn list_translation_backends(
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<Vec<BackendInfo>, String> {
    let config = state.loaded_config().await?.translation;

    let diagnostics = state.translation_diagnostics.clone();
    let app_handle = app.clone();

    async_runtime::spawn_blocking(move || {
        let manager = TranslationManager::new(config, app_handle, diagnostics);
        manager.list_backends()
    })
    .await
    .map_err(|err| {
        let message = format!("Translation backend listing task failed: {}", err);
        warn!("{}", message);
        message
    })
}

/// Translate a single text input (for debugging/UI testing)
#[tauri::command]
pub async fn translate_once(
    text: String,
    source_language: String,
    target_language: String,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<TranslationOutcome, String> {
    let config = state.loaded_config().await?.translation;

    let diagnostics = state.translation_diagnostics.clone();
    let manager = TranslationManager::new(config, app, diagnostics);
    Ok(manager
        .translate_with_fallback(&text, &source_language, &target_language)
        .await)
}

/// Get diagnostics for translation backends
#[tauri::command]
pub async fn get_translation_diagnostics(
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<TranslationDiagnostics, String> {
    let config = state.loaded_config().await?.translation;

    let diagnostics = state.translation_diagnostics.clone();
    let app_handle = app.clone();

    async_runtime::spawn_blocking(move || {
        let manager = TranslationManager::new(config, app_handle, diagnostics);
        manager.diagnostics_snapshot()
    })
    .await
    .map_err(|err| {
        let message = format!("Translation diagnostics task failed: {}", err);
        warn!("{}", message);
        message
    })
}

#[tauri::command]
pub async fn start_translation(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: Option<String>,
    shortcut_monitor: Option<crate::capture_target::CaptureMonitor>,
) -> Result<(), overlay::preparation::StartError> {
    let id = request_id.as_deref();
    let mut preparation = state
        .session_lifecycle
        .lock_for_start(id, &state.startup_gate)
        .await?;
    info!("Starting translation...");
    let selection =
        overlay::preparation::for_capture(&app, &state, &mut preparation, id, shortcut_monitor)
            .await?;
    let config = lock_or_recover(&state.config).clone();
    let session_id = state.pipeline_clock.begin_session();
    preparation.started(
        &app,
        &state.pipeline_clock,
        overlay::preparation::StartedSession {
            session_id,
            request_id,
            source_language: config.source_language.clone(),
            target_language: config.target_language.clone(),
        },
    )?;
    crate::capture_loop::launch(app, &state, selection, session_id, config, None);
    Ok(())
}

/// Stop the translation process
///
/// Called from JavaScript: `await invoke('stop_translation');`
#[tauri::command]
pub async fn stop_translation(state: State<'_, AppState>, app: AppHandle) -> Result<(), String> {
    let _control = state.session_lifecycle.lock_for_stop().await;
    info!("Stopping translation...");
    let stopped_session_id = state.stop_capture().await?;

    if let Err(error) = overlay::preparation::fold(&app).await {
        warn!("Failed to hide overlay window: {error}");
    }
    let _ = app.emit(
        "translation-update",
        TranslationPayload::stopped(stopped_session_id, 0),
    );

    info!("✅ Translation stopped!");
    Ok(())
}

// =============================================================================
// OVERLAY COMMANDS
// =============================================================================

// =============================================================================
// FOUNDRY SETUP WIZARD COMMANDS
// =============================================================================

/// Show the foundry-wizard window, resetting state for a fresh run
#[tauri::command]
pub async fn open_engine_wizard(app: AppHandle, existing: Option<bool>) -> Result<(), String> {
    crate::wizard_window::open(&app, existing.unwrap_or(false))
}

/// Hide the foundry-wizard window and notify the main window
#[tauri::command]
pub fn close_engine_wizard(
    app: AppHandle,
    model_downloaded: bool,
    selected_model: Option<String>,
) -> Result<(), String> {
    crate::wizard_window::close(&app, model_downloaded, selected_model)
}

#[tauri::command]
pub async fn wizard_install_engine(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let manifest =
        crate::engine_manifest::EngineManifest::shipped().map_err(|error| error.to_string())?;
    // Falls back to the independently recorded root, so a lost registration no
    // longer sends setup to a different directory and a re-download (#65).
    let cache_dir = crate::engine_recovery::install_cache_root(
        &state.loaded_config().await?.translation.foundry_local,
    );

    match hy_mt_installer::install(&app, cache_dir).await {
        Ok(paths) => {
            let runtime = paths.managed_config(&manifest);
            {
                let mut config = lock_or_recover(&state.config);
                config.translation.enable_foundry_local = true;
                config.translation.allow_mock_fallback = false;
                config.translation.foundry_local.model = Some(manifest.model.id.clone());
                config.translation.foundry_local.endpoint_url =
                    Some(hy_mt_runtime::endpoint_url(&runtime));
                config.translation.foundry_local.managed_runtime = Some(runtime);
                // Kept independently of the runtime record so a future config
                // problem cannot hide this install from setup (#65).
                config.translation.foundry_local.engine_cache_root =
                    crate::engine_recovery::cache_root_of(&paths);
                save_config(&app, &config)?;
            }
            Ok(())
        }
        Err(error) => {
            warn!("Local Translation Engine install failed: {}", error);
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn wizard_start_service(state: State<'_, AppState>) -> Result<String, String> {
    let runtime = state
        .loaded_config()
        .await?
        .translation
        .foundry_local
        .managed_runtime
        .ok_or_else(|| "ENGINE_NOT_INSTALLED".to_string())?;
    hy_mt_runtime::ensure_ready(&runtime, Duration::from_secs(90)).await
}

#[tauri::command]
pub async fn wizard_test_translation(
    state: State<'_, AppState>,
    source_text: String,
    source_language: String,
    target_language: String,
) -> Result<WizardTranslationTest, String> {
    let config = state.loaded_config().await?.translation.foundry_local;
    let backend = FoundryLocalBackend::new(config);
    let started = Instant::now();
    let translated_text = backend
        .translate(&source_text, &source_language, &target_language)
        .await
        .map_err(|error| error.to_string())?;
    if translated_text.trim().is_empty() || translated_text.trim() == source_text.trim() {
        return Err("ENGINE_SAMPLE_TRANSLATION_FAILED".to_string());
    }
    Ok(WizardTranslationTest {
        translated_text,
        latency_ms: started.elapsed().as_millis() as u64,
    })
}
