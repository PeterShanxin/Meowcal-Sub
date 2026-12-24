//! Bringing the main window back, and saying once that closing it does not quit.
//!
//! The tray and a second start of the app both use [`reveal`], because either
//! can find the window hidden in the tray, minimized, or behind other windows.

use tauri::{AppHandle, Emitter, Manager, Window};

use crate::app_state::AppState;
use crate::sync_utils::lock_or_recover;

/// A tray menu item that the main window's page carries out.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TrayRequest {
    SelectArea,
    Settings,
}

/// Show, restore and focus the window the user can work in. Until the first
/// setup ends that is the setup window: Home stays hidden behind it.
pub fn reveal(app: &AppHandle) {
    let label = if crate::window_startup::main_startup_allowed() {
        "main"
    } else {
        "foundry-wizard"
    };
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.show();
        // Showing a minimized window leaves it minimized.
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// Another copy of this app was started. It has handed over and exits.
pub fn second_start(app: &AppHandle) {
    tracing::info!("The app was started again; showing the running window");
    reveal(app);
}

/// Hand a tray request to the page, or show the setup window when there is no
/// Home to act on it yet.
pub fn request(app: &AppHandle, request: TrayRequest) {
    if !crate::window_startup::main_startup_allowed() {
        return reveal(app);
    }
    if request == TrayRequest::Settings {
        reveal(app);
    }
    if let Err(error) = app.emit_to("main", "tray-request", request) {
        tracing::warn!(%error, "Could not hand a tray request to the main window");
    }
}

/// Ask the page to explain the tray the first time the user closes the window.
/// Returns whether it does, in which case the window has to stay open.
pub fn explain_first_close(window: &Window) -> bool {
    // Closed from the taskbar while minimized: nobody would see the message.
    if window.is_minimized().unwrap_or(false) {
        return false;
    }
    let app = window.app_handle();
    let state = app.state::<AppState>();
    {
        let mut config = lock_or_recover(&state.config);
        if std::mem::replace(&mut config.tray_explained, true) {
            return false;
        }
        crate::config_save::save_or_warn(app, &config, "tray explanation");
    }
    // The taskbar can close a window that other windows cover.
    let _ = window.set_focus();
    app.emit_to("main", "explain-tray", ()).is_ok()
}

#[tauri::command]
pub fn show_main_window(app: AppHandle) {
    reveal(&app);
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::TrayRequest;

    #[test]
    fn tray_requests_keep_the_names_the_page_listens_for() {
        for (request, name) in [
            (TrayRequest::SelectArea, r#""selectArea""#),
            (TrayRequest::Settings, r#""settings""#),
        ] {
            assert_eq!(serde_json::to_string(&request).unwrap(), name);
        }
    }
}
