//! Capture policy for the initially hidden translation window.
use tauri::{AppHandle, Manager, WebviewWindow};

pub struct OverlayCapture {
    pub(super) excluded: bool,
}

/// Tauri runs setup on the window event loop after building configured windows.
pub fn configure(app: &AppHandle) {
    let result = app
        .get_webview_window("overlay")
        .ok_or_else(|| "Overlay window not found".to_string())
        .and_then(|window| exclude(&window));
    if let Err(error) = &result {
        tracing::warn!(%error, "Could not exclude the overlay from capture; subtitles must stay outside the capture area");
    }
    app.manage(OverlayCapture {
        excluded: result.is_ok(),
    });
}

#[cfg(windows)]
fn exclude(window: &WebviewWindow) -> Result<(), String> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE,
    };

    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    unsafe { SetWindowDisplayAffinity(HWND(hwnd.0), WDA_EXCLUDEFROMCAPTURE) }
        .map_err(|e| e.to_string())
}

#[cfg(not(windows))]
fn exclude(_: &WebviewWindow) -> Result<(), String> {
    Err("Window display affinity requires Windows".into())
}
