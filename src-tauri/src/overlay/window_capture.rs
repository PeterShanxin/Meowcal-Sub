//! Capture policy for the initially hidden translation window.
use std::sync::atomic::{AtomicU8, Ordering};
use tauri::{AppHandle, Manager, WebviewWindow};

const UNKNOWN: u8 = 0;
const EXCLUDED: u8 = 1;
const INCLUDED: u8 = 2;

pub struct OverlayCapture(AtomicU8);

impl OverlayCapture {
    pub(super) fn new(excluded: bool) -> Self {
        Self(AtomicU8::new(if excluded { EXCLUDED } else { UNKNOWN }))
    }

    pub(super) fn excluded(&self) -> bool {
        self.0.load(Ordering::Acquire) == EXCLUDED
    }

    fn apply(
        &self,
        excluded: bool,
        set_excluded: impl FnOnce(bool) -> Result<(), String>,
    ) -> Result<(), String> {
        let current = self.0.load(Ordering::Acquire);
        let target = if excluded { EXCLUDED } else { INCLUDED };
        if current == target {
            return Ok(());
        }
        match set_excluded(excluded) {
            Ok(()) => {
                self.0.store(target, Ordering::Release);
                Ok(())
            }
            Err(error) if excluded && current == UNKNOWN => {
                // Preserve the existing fallback on unsupported capture paths.
                tracing::warn!(%error, "Could not exclude the overlay from capture; subtitles must stay outside the capture area");
                Ok(())
            }
            Err(error) if excluded => Err(format!(
                "Could not exclude the overlay from capture: {error}"
            )),
            Err(error) => Err(format!(
                "Could not show the overlay in screen capture: {error}"
            )),
        }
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
    app.state::<OverlayCapture>()
        .apply(excluded, |excluded| set_excluded(window, excluded))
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opting_out_must_restore_capture_exclusion() {
        let capture = OverlayCapture::new(true);
        assert!(capture.excluded());
        capture.apply(false, |_| Ok(())).unwrap();
        assert!(!capture.excluded());
        let result = capture.apply(true, |_| Err("denied".into()));
        assert!(result.is_err());
        assert!(!capture.excluded());
        capture.apply(true, |_| Ok(())).unwrap();
        assert!(capture.excluded());
    }

    #[test]
    fn unsupported_exclusion_keeps_the_legacy_fallback() {
        let capture = OverlayCapture::new(false);
        capture.apply(true, |_| Err("unsupported".into())).unwrap();
        assert!(!capture.excluded());
    }
}
