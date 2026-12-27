//! Reading and writing the settings the UI edits.
//!
//! The submitted settings are not the whole config. Capture region, DPI scale,
//! window geometry, and the installed engine's registration are owned by the
//! app, not by the settings form, so they are folded back in before anything
//! is written. `config_save` owns durability from there.

use tauri::{async_runtime, AppHandle, Emitter, Manager, State};
use tracing::{info, warn};

use crate::app_state::AppState;
use crate::capture_target::CaptureSelection;
use crate::config::{save_config, AppConfig, WindowPreferences};
use crate::sync_utils::lock_or_recover;

const LAST_UPDATE_CHECK: &str = "lastUpdateCheckTimeMs";
/// The submitted settings are in use, but the file could not be written. Home
/// matches this code (`settings-writer.ts`) and lets a translation start.
const NOT_SAVED: &str = "SETTINGS_NOT_SAVED";

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HomeOverlayField {
    FontSize,
    TextColor,
    LightBackground,
    PlateOpacity,
    PlateInitialPosition,
    ShowInScreenCapture,
    ShowDiagnostics,
}

/// Start with the live overlay so fields outside the edit, including the pin, survive.
fn merge_overlay_fields(updated: &mut AppConfig, live: &AppConfig, fields: &[HomeOverlayField]) {
    let submitted = std::mem::replace(&mut updated.overlay, live.overlay.clone());
    let overlay = &mut updated.overlay;
    for field in fields {
        match field {
            HomeOverlayField::FontSize => overlay.font_size = submitted.font_size,
            HomeOverlayField::TextColor => overlay.text_color.clone_from(&submitted.text_color),
            HomeOverlayField::LightBackground => {
                overlay.light_background = submitted.light_background
            }
            HomeOverlayField::PlateOpacity => {
                overlay.plate_opacity = submitted.plate_opacity.min(100)
            }
            HomeOverlayField::PlateInitialPosition => {
                overlay.plate_initial_position = submitted.plate_initial_position
            }
            HomeOverlayField::ShowInScreenCapture => {
                overlay.show_in_screen_capture = submitted.show_in_screen_capture
            }
            HomeOverlayField::ShowDiagnostics => {
                overlay.show_diagnostics = submitted.show_diagnostics
            }
        }
    }
}

/// The settings currently in effect, once startup has finished loading them.
pub async fn current(state: &AppState) -> Result<AppConfig, String> {
    state.startup_gate.wait_until_ready().await?;
    info!("Getting settings...");
    let config = lock_or_recover(&state.config);
    Ok(config.clone())
}

#[tauri::command]
pub async fn save_settings(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: Option<AppConfig>,
    preserve_languages: Option<bool>,
    edited_overlay_fields: Option<Vec<HomeOverlayField>>,
    overlay_edit: Option<crate::overlay::settings::OverlayEdit>,
) -> Result<(), String> {
    match (settings, overlay_edit) {
        (Some(settings), None) => {
            save(
                app,
                &state,
                settings,
                preserve_languages,
                edited_overlay_fields.unwrap_or_default(),
            )
            .await
        }
        (None, Some(edit)) => {
            state.startup_gate.wait_until_ready().await?;
            let visibility = match &edit {
                crate::overlay::settings::OverlayEdit::ScreenCaptureVisibility { value } => {
                    Some(*value)
                }
                _ => None,
            };
            let app_handle = app.clone();
            async_runtime::spawn_blocking(move || {
                let app = app_handle;
                let state = app.state::<AppState>();
                crate::config_save::update_live(
                    &state.config,
                    |config| edit.apply(&mut config.overlay),
                    |config| {
                        edit.validate(
                            state
                                .current_capture_selection()
                                .as_ref()
                                .map(|s| &s.monitor),
                        )?;
                        save_config(&app, config)
                    },
                )
                .map(|_| ())
            })
            .await
            .map_err(|e| e.to_string())??;
            if let Err(error) = app.emit_to("main", "overlay-edit-saved", visibility) {
                warn!(%error, "Could not notify Home of the overlay edit");
            }
            Ok(())
        }
        _ => Err("Supply settings or an overlay edit".into()),
    }
}

/// Apply submitted settings to the running app and persist them. They stay in
/// use for this run when the file cannot be written.
pub async fn save(
    app: AppHandle,
    state: &AppState,
    settings: AppConfig,
    preserve_languages: Option<bool>,
    edited_overlay_fields: Vec<HomeOverlayField>,
) -> Result<(), String> {
    state.startup_gate.wait_until_ready().await?;
    // Take the storage owner before the save lock. Recovery saves in the same order.
    let change_cpu = settings.translation.local_engine.cpu_only
        != lock_or_recover(&state.config)
            .translation
            .local_engine
            .cpu_only;
    let _owner = if change_cpu {
        Some(state.recovery.worker.lock().await)
    } else {
        None
    };
    // An explicit Home language edit and Start must agree on which pair was saved.
    let _control = if preserve_languages == Some(false) {
        Some(state.session_lifecycle.control.lock().await)
    } else {
        None
    };
    let _save = state.settings_save.lock().await;
    let preserve_languages = home_pair_policy(
        &settings,
        &lock_or_recover(&state.config),
        state.is_translation_running(),
        preserve_languages,
    )?;
    info!("Saving settings...");

    // Through the same path the window events use, rather than reading the
    // window here: that copy lacked the minimised and offscreen guards, so
    // saving any setting while minimised stored the minimised geometry.
    let main_window_present = match app.get_webview_window("main") {
        Some(window) => {
            crate::window_lifecycle::remember_main_geometry(&window.as_ref().window());
            true
        }
        None => false,
    };

    let app_handle = app.clone();
    let (updated, written) = async_runtime::spawn_blocking(move || {
        let state = app_handle.state::<AppState>();
        crate::config_save::apply_live(
            &state.config,
            |config| {
                let selection = state.current_capture_selection();
                let preferences = main_window_present.then(|| config.window_preferences.clone());
                *config = merge_app_owned_state(
                    settings,
                    selection.as_ref(),
                    preferences,
                    config,
                    preserve_languages,
                    &edited_overlay_fields,
                );
            },
            |config| save_config(&app_handle, config),
        )
    })
    .await
    .map_err(|err| {
        let message = format!("Failed to spawn save_config task: {}", err);
        warn!("{}", message);
        message
    })?;

    crate::logging_settings::apply(updated.logging.level);
    // An overlapping save may have changed the mode since the check above. Unchanged is free.
    crate::core_client::select_cpu_only(updated.translation.local_engine.cpu_only)?;
    written.map_err(|err| {
        warn!("Failed to save settings, which stay in use for this run: {err}");
        format!("{NOT_SAVED}: {err}")
    })
}

/// A locale edit changes only its own field. Whole-settings snapshots from
/// another window may predate the edit and must not overwrite it.
pub async fn save_language(
    app: AppHandle,
    state: &AppState,
    language: crate::ui_language::UiLanguage,
) -> Result<(), String> {
    state.startup_gate.wait_until_ready().await?;
    let _save = state.settings_save.lock().await;
    let app_handle = app.clone();
    let updated = async_runtime::spawn_blocking(move || {
        let state = app_handle.state::<AppState>();
        crate::config_save::update_live(
            &state.config,
            |config| config.ui_language = language,
            |config| save_config(&app_handle, config),
        )
    })
    .await
    .map_err(|error| format!("Failed to run language save: {error}"))??;
    crate::ui_language::apply(&app, updated.ui_language);
    Ok(())
}

/// Persist only the update clock. A completed background check must not reapply
/// a stale webview settings snapshot or reconfigure a live translation engine.
#[tauri::command]
pub async fn record_automatic_update_check(
    completed_at_ms: u64,
    state: State<'_, AppState>,
    app: AppHandle,
) -> Result<(), String> {
    state.startup_gate.wait_until_ready().await?;
    let _save = state.settings_save.lock().await;
    async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        crate::config_save::update_live(
            &state.config,
            |config| set_last_update_check(config, completed_at_ms),
            |config| save_config(&app, config),
        )
        .map(|_| ())
    })
    .await
    .map_err(|error| format!("Failed to save the update clock: {error}"))?
}

fn set_last_update_check(config: &mut AppConfig, completed_at_ms: u64) {
    config
        .unmodelled
        .insert(LAST_UPDATE_CHECK.into(), completed_at_ms.into());
}

fn home_pair_policy(
    submitted: &AppConfig,
    live: &AppConfig,
    running: bool,
    preserve: Option<bool>,
) -> Result<bool, String> {
    use crate::language_catalog::canonical_tag;
    if preserve == Some(false) && running {
        if canonical_tag(&submitted.source_language) != canonical_tag(&live.source_language)
            || canonical_tag(&submitted.target_language) != canonical_tag(&live.target_language)
        {
            return Err(
                "Translation has started. Stop translation and retry the language change.".into(),
            );
        }
        return Ok(true);
    }
    Ok(preserve.unwrap_or(running))
}

/// Fold app-owned state back into the settings the UI submitted.
///
/// `window_preferences` is `None` when there is no main window to measure, in
/// which case whatever the form submitted stands.
fn merge_app_owned_state(
    submitted: AppConfig,
    selection: Option<&CaptureSelection>,
    window_preferences: Option<WindowPreferences>,
    live: &AppConfig,
    preserve_languages: bool,
    edited_overlay_fields: &[HomeOverlayField],
) -> AppConfig {
    let mut updated = submitted;
    merge_home_settings(
        &mut updated,
        live,
        preserve_languages,
        Some(edited_overlay_fields),
    );

    updated.last_capture_region = selection.map(|s| s.region);
    updated.last_capture_scale_factor = selection.map(|s| s.monitor.scale_factor);
    updated.last_capture_monitor = selection.map(|s| s.monitor.clone());
    // Only a session writes its areas; a settings snapshot never carries them.
    updated.last_areas = live.last_areas.clone();
    if let Some(preferences) = window_preferences {
        updated.window_preferences = preferences;
    }
    updated
}

pub(crate) fn merge_home_settings(
    updated: &mut AppConfig,
    live: &AppConfig,
    preserve_languages: bool,
    edited_overlay_fields: Option<&[HomeOverlayField]>,
) {
    if preserve_languages {
        updated.source_language.clone_from(&live.source_language);
        updated.target_language.clone_from(&live.target_language);
    }
    updated.ui_language = live.ui_language;
    updated.tray_explained = live.tray_explained;
    updated.translation_shortcuts = live.translation_shortcuts.clone();
    let Some(fields) = edited_overlay_fields else {
        // Direct POST /api/settings accepts a full config without Home edit metadata.
        updated
            .overlay
            .subtitle_plate
            .clone_from(&live.overlay.subtitle_plate);
        return;
    };
    merge_overlay_fields(updated, live, fields);
    if let Some(value) = live.unmodelled.get(LAST_UPDATE_CHECK) {
        updated
            .unmodelled
            .insert(LAST_UPDATE_CHECK.into(), value.clone());
    } else {
        updated.unmodelled.remove(LAST_UPDATE_CHECK);
    }

    let engine = &mut updated.translation.local_engine;
    engine.preserve_managed_runtime_from(&live.translation.local_engine);
    engine
        .engine_cache_root
        .clone_from(&live.translation.local_engine.engine_cache_root);
}

#[cfg(test)]
#[path = "settings_service_tests.rs"]
mod tests;
