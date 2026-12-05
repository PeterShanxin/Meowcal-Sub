use crate::app_state::AppState;
use serde_json::Value;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

#[tauri::command]
pub async fn automatic_profile(
    app: AppHandle,
    state: State<'_, AppState>,
    action: Option<String>,
) -> Result<Value, String> {
    // Serialize reconfiguration with native Start from every window.
    let reservation = if matches!(action.as_deref(), Some("download" | "calibrate")) {
        Some(
            state
                .session_lifecycle
                .control
                .try_lock()
                .map_err(|_| "TRANSLATION_ACTIVE")?,
        )
    } else {
        None
    };
    if reservation.as_ref().is_some_and(|guard| {
        !matches!(
            **guard,
            crate::overlay::preparation::Preparation::Idle
                | crate::overlay::preparation::Preparation::Failed { .. }
        )
    }) || (action.is_some() && state.is_translation_running())
    {
        return Err("TRANSLATION_ACTIVE".into());
    }
    let progress_app = app.clone();
    let progress = Arc::new(move |line: String| {
        let _ = progress_app.emit_to("main", "automatic-progress", line);
    });
    let view = crate::core_client::automatic_profile(action.as_deref(), progress).await?;
    if action.as_deref() == Some("claim") && view["offer"] == true {
        // A global shortcut can start translation while Home is hidden in the tray.
        if let Some(home) = app.get_webview_window("main") {
            if home.is_minimized().unwrap_or(false) {
                let _ = home.unminimize();
            }
            if !home.is_visible().unwrap_or(true) {
                let _ = home.show();
                let _ = home.set_focus();
            }
        }
    }
    Ok(view)
}
