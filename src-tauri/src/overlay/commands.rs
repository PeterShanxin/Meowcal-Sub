// =============================================================================
// OVERLAY WINDOW COMMANDS - input behaviour of the floating overlay
// =============================================================================
// Session exit and native hit-testing commands live beside the overlay window
// code they drive.
// =============================================================================

use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tracing::{info, warn};

use super::preparation::{fold_after, OVERLAY_FAREWELL_GRACE, OVERLAY_FOLD_GRACE};
use crate::app_state::AppState;
use crate::event_payloads::TranslationPayload;

/// Stop holds the session lock until the overlay is hidden, so a new Start
/// cannot show the overlay before this Stop's delayed hide.
pub async fn stop_session(
    state: &AppState,
    app: &AppHandle,
    fold_grace: Duration,
) -> Result<(), String> {
    let _control = state.session_lifecycle.lock_for_stop().await;
    info!("Stopping translation...");
    let stopped_session_id = state.stop_capture().await?;
    crate::core_client::idle::capture_stopped();

    if let Err(error) = fold_after(app, fold_grace).await {
        warn!("Failed to hide overlay window: {error}");
    }
    let _ = app.emit(
        "translation-update",
        TranslationPayload::stopped(stopped_session_id, 0),
    );

    info!("✅ Translation stopped!");
    Ok(())
}

/// `return_home` is the island's Exit to Home after a failure, where the user
/// needs Home. A plain exit leaves every window where the user had it while the
/// island says goodbye.
#[tauri::command]
pub async fn exit_translation(
    state: State<'_, AppState>,
    app: AppHandle,
    return_home: bool,
    open_repair: Option<bool>,
) -> Result<(), String> {
    let grace = if return_home {
        OVERLAY_FOLD_GRACE
    } else {
        OVERLAY_FAREWELL_GRACE
    };
    stop_session(&state, &app, grace).await?;
    let main = crate::window_lifecycle::announce_exit(&app, return_home)?;
    if return_home {
        main.unminimize().map_err(|e| e.to_string())?;
        main.show().map_err(|e| e.to_string())?;
        main.set_focus().map_err(|e| e.to_string())?;
        if open_repair == Some(true) {
            app.emit_to("main", "check-repair-requested", ())
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

/// Set whether the overlay window ignores cursor events (click-through)
///
/// When `ignore` is true, the overlay is click-through (default during translation).
/// When `ignore` is false, the overlay can receive mouse events (for settings interaction).
///
/// Called from JavaScript: `await invoke('set_overlay_click_through', { ignore: false });`
#[tauri::command]
pub fn set_overlay_click_through(app: AppHandle, ignore: bool) -> Result<(), String> {
    let window = app
        .get_webview_window("overlay")
        .ok_or("Overlay window not found")?;

    window
        .set_ignore_cursor_events(ignore)
        .map_err(|e| format!("Failed to set cursor events: {}", e))?;

    super::window_focus::allow_interaction(&window)?;

    Ok(())
}
