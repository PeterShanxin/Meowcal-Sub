//! Showing and hiding the setup wizard window.
//!
//! Closing it is not destroying it: `window_lifecycle::close_behavior` hides
//! the wizard so it can be reopened, and both paths tell the main window the
//! wizard is gone so it can refresh engine status.

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};
use tracing::info;

static EXISTING_ENGINE: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn wizard_existing_engine() -> bool {
    EXISTING_ENGINE.load(Ordering::Acquire)
}

/// What Setup's install would download, with exact sizes, or `null` when Core
/// cannot report it; Setup then shows the model's approximate size.
#[tauri::command]
pub async fn wizard_downloads(app: AppHandle) -> Option<serde_json::Value> {
    let state = app.state::<crate::app_state::AppState>();
    match crate::core_client::setup_downloads().await {
        Ok(Some(mut downloads)) => {
            let manifest = crate::engine_manifest::EngineManifest::shipped().ok()?;
            if crate::engine_recovery::folder::setup_model(&state, &manifest)
                .await
                .is_some()
            {
                downloads["modelBytes"] = 0.into();
            }
            Some(downloads)
        }
        Ok(None) => None,
        Err(error) => {
            tracing::warn!("Setup download sizes unavailable: {error}");
            None
        }
    }
}

/// Show the foundry-wizard window, resetting state for a fresh run
pub fn open(app: &AppHandle, existing: bool) -> Result<(), String> {
    info!("Opening Foundry setup wizard");
    EXISTING_ENGINE.store(existing, Ordering::Release);
    let window = crate::configured_window::get_or_create(app, "foundry-wizard")?;

    // Emit reset event so the wizard JS resets to step 1 and clears timers
    let _ = window.emit("wizard-reset", existing);
    // Setup can open before Home is visible. Place it on Home's saved display
    // before showing it, including when the internal panel is not primary.
    if let Some(monitor) = app
        .get_webview_window("main")
        .and_then(|home| home.current_monitor().ok().flatten())
    {
        let size = window.outer_size().map_err(|e| e.to_string())?;
        let bounds = monitor.work_area();
        let x = bounds.position.x
            + (i64::from(bounds.size.width)
                .saturating_sub(i64::from(size.width))
                .max(0)
                / 2) as i32;
        let y = bounds.position.y
            + (i64::from(bounds.size.height)
                .saturating_sub(i64::from(size.height))
                .max(0)
                / 2) as i32;
        window
            .set_position(tauri::PhysicalPosition::new(x, y))
            .map_err(|e| e.to_string())?;
    } else {
        window.center().map_err(|e| e.to_string())?;
    }
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())?;
    Ok(())
}

/// Hide the foundry-wizard window and notify the main window
pub fn close(
    app: &AppHandle,
    model_downloaded: bool,
    selected_model: Option<String>,
    open_privacy: bool,
) -> Result<(), String> {
    info!("Closing Foundry setup wizard");
    if let Some(window) = app.get_webview_window("foundry-wizard") {
        window.hide().map_err(|e| e.to_string())?;
    }
    // Notify main window so it can refresh status and auto-configure
    let _ = app.emit(
        "engine-wizard-closed",
        serde_json::json!({
            "modelDownloaded": model_downloaded,
            "selectedModel": selected_model,
            "openPrivacy": model_downloaded && open_privacy,
        }),
    );
    Ok(())
}
