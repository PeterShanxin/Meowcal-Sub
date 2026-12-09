//! The capture-area selector window and its desktop-snapshot background.
//!
//! The background is a screenshot rather than real
//! transparency: on some Windows/WebView2 versions a transparent webview
//! regresses to opaque grey, which would hide the desktop the user is
//! selecting from.

use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::http::{header, HeaderValue, Response, StatusCode};
use tauri::{async_runtime, AppHandle, Emitter, Manager};
use tracing::{info, warn};

use crate::capture::{self, CaptureResult};
use crate::capture_target::CaptureMonitor;
use crate::config::CaptureRegion;
use crate::sync_utils::lock_or_recover;

/// Where the held snapshot lives. Passing the slot rather than the whole
/// application state keeps the dependency one-way: `app_state` names this
/// module's payload type, and this module does not name `AppState`.
pub type SnapshotSlot = Mutex<Option<SelectorSnapshot>>;

/// The URI scheme that serves the held snapshot to the selector webview.
pub const SNAPSHOT_SCHEME: &str = "selector-snapshot";

/// A full-screen "desktop snapshot" for the area selector background.
///
/// This is a workaround for transparency regressions: instead of relying on the webview
/// to be truly transparent, we render a screenshot behind the selection UI.
///
/// The PNG stays in Rust and the webview loads it from `image_url`, so the IPC
/// payload is a few bytes instead of a base64 copy of the image.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SelectorSnapshot {
    pub selection_id: u64,
    /// This selection's snapshot on [`SNAPSHOT_SCHEME`], or empty when there is no image.
    pub image_url: String,
    /// Snapshot width in physical pixels.
    pub width: i32,
    /// Snapshot height in physical pixels.
    pub height: i32,
    #[serde(skip)]
    png: Arc<[u8]>,
}

impl SelectorSnapshot {
    fn new(selection_id: u64, png: Vec<u8>, width: i32, height: i32) -> Self {
        let image_url = if png.is_empty() {
            String::new()
        } else {
            // WebView2 reaches custom schemes as http://<scheme>.localhost.
            format!("http://{SNAPSHOT_SCHEME}.localhost/{selection_id}.png")
        };
        Self {
            selection_id,
            image_url,
            width,
            height,
            png: png.into(),
        }
    }
}

/// Open the selector for the display and selection token owned by the caller.
pub(crate) async fn open(
    app: AppHandle,
    snapshot_slot: &SnapshotSlot,
    monitor: &CaptureMonitor,
    selection_id: u64,
) -> Result<(), String> {
    info!("Opening area selector...");

    let window = crate::configured_window::get_or_create(&app, "selector")?;
    if let Err(error) = set_transitions_disabled(&window, true) {
        warn!(%error, "Could not disable selector window transitions");
    }
    window.hide().map_err(|e| e.to_string())?;
    window.set_fullscreen(false).map_err(|e| e.to_string())?;
    crate::display_monitor::place(&window, monitor)?;

    // Capture a background snapshot BEFORE showing the selector window.
    // If we capture after showing, the screenshot will include the selector UI itself.
    //
    // This is best-effort: if capture fails, we still show the selector (it will just be grey).
    let snapshot_monitor = monitor.clone();
    let png =
        match async_runtime::spawn_blocking(move || capture_desktop_snapshot(&snapshot_monitor))
            .await
        {
            Ok(Ok((png, used_fallback))) => {
                if used_fallback {
                    warn!("Area selector snapshot: GDI failed, used Graphics Capture fallback");
                } else {
                    info!("Area selector snapshot: captured via GDI");
                }
                png
            }
            Ok(Err(e)) => {
                warn!("Area selector snapshot capture failed: {}", e);
                Vec::new()
            }
            Err(join_err) => {
                warn!("Area selector snapshot task failed: {}", join_err);
                Vec::new()
            }
        };
    let snapshot = SelectorSnapshot::new(
        selection_id,
        png,
        monitor.bounds.width,
        monitor.bounds.height,
    );
    crate::display_monitor::require_present(&app, monitor)?;
    *lock_or_recover(snapshot_slot) = Some(snapshot.clone());
    let _ = window.emit("selector-background-snapshot", snapshot);

    crate::display_monitor::place(&window, monitor)?;
    window.show().map_err(|e| e.to_string())?;
    window.set_focus().map_err(|e| e.to_string())?;
    let _ = window.emit("selector-opened", ());
    info!("✅ Area selector opened!");

    Ok(())
}

fn set_transitions_disabled(window: &tauri::WebviewWindow, disabled: bool) -> Result<(), String> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::Graphics::Dwm::{DwmSetWindowAttribute, DWMWA_TRANSITIONS_FORCEDISABLED};

    let hwnd = HWND(window.hwnd().map_err(|error| error.to_string())?.0);
    let disabled = i32::from(disabled);
    // SAFETY: hwnd is the selector's live window and disabled is a valid BOOL.
    unsafe {
        DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            std::ptr::addr_of!(disabled).cast(),
            std::mem::size_of::<i32>() as u32,
        )
    }
    .map_err(|error| error.to_string())
}

/// Screenshot the selected screen for the selector background.
///
/// GDI comes first because the selector waits for this frame: one BitBlt of
/// the composed desktop takes about 25 ms at 2560x1440, while a Graphics
/// Capture session started for a single frame takes 80-135 ms, and its frame
/// also carries the mouse cursor, which would sit frozen in the background.
///
/// Returns the PNG and whether the Graphics Capture fallback produced it.
fn capture_desktop_snapshot(monitor: &CaptureMonitor) -> Result<(Vec<u8>, bool), String> {
    let (width, height) = (monitor.bounds.width, monitor.bounds.height);
    if width <= 0 || height <= 0 {
        return Err(format!("Invalid screen dimensions: {}x{}", width, height));
    }

    let region = CaptureRegion::new(0, 0, width, height);
    let desktop_region = monitor.desktop_region(region).map_err(|e| e.to_string())?;
    let (capture, used_fallback) = match capture::capture_region(&desktop_region) {
        Ok(capture) => (capture, false),
        Err(gdi_error) => {
            warn!(%gdi_error, "GDI desktop snapshot failed, trying Graphics Capture");
            let capture = capture::capture_region_graphics(monitor, &region)
                .map_err(|e| format!("GDI: {gdi_error}. Graphics Capture: {e}"))?;
            (capture, true)
        }
    };

    Ok((encode_snapshot(capture)?, used_fallback))
}

/// Turn a captured frame into the PNG the selector webview renders.
fn encode_snapshot(capture: CaptureResult) -> Result<Vec<u8>, String> {
    // The capture backends return BGRA to match the Windows APIs. The snapshot
    // is written as opaque RGB: a screenshot has nothing behind it to show
    // through, and a quarter fewer bytes shortens both encoding and the
    // webview's decode.
    let rgb = bgra_to_rgb(capture.data);

    // Encode to PNG. The selector window is shown only after this returns, so
    // encoding time is added directly to the wait after "Select subtitle area".
    // The default zlib preset spends about a second on a 1080p video frame and
    // four on a 4K one for roughly the same output size as `Fast`
    // (docs/audit-20260926/perf).
    let mut png_bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png_bytes, capture.width, capture.height);
        encoder.set_color(png::ColorType::Rgb);
        encoder.set_depth(png::BitDepth::Eight);
        encoder.set_compression(png::Compression::Fast);

        let mut writer = encoder
            .write_header()
            .map_err(|e| format!("PNG header write failed: {}", e))?;

        writer
            .write_image_data(&rgb)
            .map_err(|e| format!("PNG encoding failed: {}", e))?;
    }
    Ok(png_bytes)
}

/// Repack BGRA pixels as RGB in place. Each pixel's write position is at or
/// before its read position, so no source byte is overwritten before it is read.
fn bgra_to_rgb(mut pixels: Vec<u8>) -> Vec<u8> {
    let count = pixels.len() / 4;
    for i in 0..count {
        let (b, g, r) = (pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]);
        pixels[i * 3..i * 3 + 3].copy_from_slice(&[r, g, b]);
    }
    pixels.truncate(count * 3);
    pixels
}

/// The most recent selector background snapshot, if one is held.
pub fn snapshot(snapshot_slot: &SnapshotSlot) -> Option<SelectorSnapshot> {
    lock_or_recover(snapshot_slot).clone()
}

/// Answer a [`SNAPSHOT_SCHEME`] request: the held PNG for the current
/// selection's path, 404 for anything else, so a stale page cannot load an
/// earlier selection's image.
pub fn snapshot_response(snapshot_slot: &SnapshotSlot, path: &str) -> Response<Vec<u8>> {
    let png = lock_or_recover(snapshot_slot)
        .as_ref()
        .filter(|held| !held.png.is_empty() && path == format!("/{}.png", held.selection_id))
        .map(|held| held.png.to_vec());
    let Some(png) = png else {
        let mut response = Response::new(Vec::new());
        *response.status_mut() = StatusCode::NOT_FOUND;
        return response;
    };
    let mut response = Response::new(png);
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::from_static("image/png"));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// Close the area selector overlay window.
pub fn close(app: &AppHandle, snapshot_slot: &SnapshotSlot) -> Result<(), String> {
    info!("Closing area selector...");

    let Some(window) = app.get_webview_window("selector") else {
        return Err("Selector window not found".to_string());
    };

    if let Err(error) = set_transitions_disabled(&window, true) {
        warn!(%error, "Could not disable selector window transitions");
    }
    window.hide().map_err(|e| e.to_string())?;
    // Drop the snapshot so a closed selector does not hold a screen-sized PNG.
    *lock_or_recover(snapshot_slot) = None;
    info!("✅ Area selector closed!");

    Ok(())
}

#[cfg(test)]
#[path = "selector_window_tests.rs"]
mod tests;
