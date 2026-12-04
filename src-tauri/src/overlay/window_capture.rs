//! Capture policy for the initially hidden translation window.
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager, WebviewWindow};

pub struct OverlayCapture(AtomicBool);

impl OverlayCapture {
    pub(super) fn new(excluded: bool) -> Self {
        Self(AtomicBool::new(excluded))
    }

    pub(super) fn excluded(&self) -> bool {
        self.0.load(Ordering::Acquire)
    }
}

/// Tauri runs setup on the window event loop after building configured windows.
pub fn configure(app: &AppHandle) {
    let result = app
        .get_webview_window("overlay")
        .ok_or_else(|| "Overlay window not found".to_string())
        .and_then(|window| set_excluded(&window, true));
    if let Err(error) = &result {
        tracing::warn!(%error, "Could not exclude the overlay from capture; subtitles must stay outside the capture area");
    }
    app.manage(OverlayCapture::new(result.is_ok()));
}

pub(super) fn apply(app: &AppHandle, window: &WebviewWindow, excluded: bool) -> Result<(), String> {
    let capture = app.state::<OverlayCapture>();
    if capture.excluded() == excluded {
        return Ok(());
    }
    match set_excluded(window, excluded) {
        Ok(()) => {
            capture.0.store(excluded, Ordering::Release);
            Ok(())
        }
        Err(error) if excluded => {
            tracing::warn!(%error, "Could not exclude the overlay from capture; subtitles must stay outside the capture area");
            Ok(())
        }
        Err(error) => Err(format!(
            "Could not show the overlay in screen capture: {error}"
        )),
    }
}

#[cfg(windows)]
fn set_excluded(window: &WebviewWindow, excluded: bool) -> Result<(), String> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
    };

    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    let affinity = if excluded {
        WDA_EXCLUDEFROMCAPTURE
    } else {
        WDA_NONE
    };
    unsafe { SetWindowDisplayAffinity(HWND(hwnd.0), affinity) }.map_err(|e| e.to_string())
}

#[cfg(not(windows))]
fn set_excluded(_: &WebviewWindow, _: bool) -> Result<(), String> {
    Err("Window display affinity requires Windows".into())
}
