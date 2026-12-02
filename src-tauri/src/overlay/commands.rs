// =============================================================================
// OVERLAY WINDOW COMMANDS - input behaviour of the floating overlay
// =============================================================================
// Session exit and native hit-testing commands live beside the overlay window
// code they drive.
// =============================================================================

use tauri::{AppHandle, Manager, State};

use crate::app_state::AppState;

#[tauri::command]
pub async fn exit_translation(state: State<'_, AppState>, app: AppHandle) -> Result<(), String> {
    crate::commands::stop_translation(state, app.clone()).await?;
    crate::window_lifecycle::return_to_home(&app)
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

    super::window_focus::allow_interaction(&window, false)?;

    Ok(())
}
