//! What Meowcal itself put on the screen a moment ago.

use crate::ocr::scout::identity;
use crate::sync_utils::lock_or_recover;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

/// The translations on screen a moment ago. When the overlay is visible to
/// screen capture, a scan reads Meowcal's own plates; they must not be found
/// as subtitles.
#[derive(Clone, Default)]
pub struct Shown(Arc<Mutex<VecDeque<String>>>);

impl Shown {
    const KEPT: usize = 24;

    pub fn add(&self, text: &str) {
        let text = identity(text);
        if text.is_empty() {
            return;
        }
        let mut shown = lock_or_recover(&self.0);
        if shown.len() == Self::KEPT {
            shown.pop_front();
        }
        shown.push_back(text);
    }

    pub fn holds(&self, text: &str) -> bool {
        let text = identity(text);
        text.chars().count() >= 2
            && lock_or_recover(&self.0)
                .iter()
                .any(|shown| shown.contains(&text) || text.contains(shown.as_str()))
    }
}

/// Meowcal's own windows on a monitor. Home and its other windows are full of
/// text that is never a subtitle. The overlay is left out: it has its own rule.
pub(crate) struct OwnWindows {
    /// Each window's handle and its place in the monitor's logical pixels.
    windows: Vec<(isize, crate::config::CaptureRegion)>,
    overlay: Option<isize>,
    origin: (i32, i32),
    scale: f64,
}

impl OwnWindows {
    pub(crate) fn on(
        app: &tauri::AppHandle,
        monitor: &crate::capture_target::CaptureMonitor,
    ) -> Self {
        use tauri::Manager;
        let mut overlay = None;
        let mut windows = Vec::new();
        for (label, window) in app.webview_windows() {
            let handle = handle(&window);
            if label == "overlay" {
                overlay = handle;
            } else if window.is_visible().unwrap_or(false)
                && !window.is_minimized().unwrap_or(false)
            {
                if let (Ok(position), Ok(size)) = (window.outer_position(), window.outer_size()) {
                    let place = local((position.x, position.y), (size.width, size.height), monitor);
                    windows.push((handle.unwrap_or(0), place));
                }
            }
        }
        Self {
            windows,
            overlay,
            origin: (monitor.bounds.x, monitor.bounds.y),
            scale: scale(monitor),
        }
    }

    /// Whether the screen shows one of the windows, or the taskbar, at a
    /// point given in the monitor's logical pixels. A window behind a video
    /// shows the video, and so does the taskbar behind a full-screen one.
    pub(crate) fn shows(&self, x: f32, y: f32) -> bool {
        let inside = |place: &crate::config::CaptureRegion| {
            x >= place.x as f32
                && x <= (place.x + place.width) as f32
                && y >= place.y as f32
                && y <= (place.y + place.height) as f32
        };
        let point = (
            self.origin.0 + (f64::from(x) * self.scale).round() as i32,
            self.origin.1 + (f64::from(y) * self.scale).round() as i32,
        );
        let top = window_at(point);
        // The taskbar's search box is centred low on the screen, where a
        // subtitle would be.
        if top.is_some_and(is_taskbar) {
            return true;
        }
        if !self.windows.iter().any(|(_, place)| inside(place)) {
            return false;
        }
        match top {
            // The overlay is in front while the user works with it and tells
            // nothing about what lies beneath; the window's place decides.
            Some(top) if Some(top) != self.overlay => {
                self.windows.iter().any(|(handle, _)| *handle == top)
            }
            _ => true,
        }
    }

    /// `region` without the rows a taskbar along the bottom covers: an area
    /// that reaches under it would read the taskbar's labels as subtitle text.
    pub(crate) fn above_taskbar(
        &self,
        region: crate::config::CaptureRegion,
    ) -> crate::config::CaptureRegion {
        let physical = |value: i32| (f64::from(value) * self.scale).round() as i32;
        let point = (
            self.origin.0 + physical(region.x + region.width / 2),
            self.origin.1 + physical(region.y + region.height - 1),
        );
        let Some(top) = window_at(point)
            .filter(|window| is_taskbar(*window))
            .and_then(top_edge)
        else {
            return region;
        };
        let top = (f64::from(top - self.origin.1) / self.scale).floor() as i32;
        if top <= region.y || top >= region.y + region.height {
            return region;
        }
        crate::config::CaptureRegion::new(region.x, region.y, region.width, top - region.y)
    }
}

#[cfg(windows)]
fn handle(window: &tauri::WebviewWindow) -> Option<isize> {
    window.hwnd().ok().map(|hwnd| hwnd.0 as isize)
}

#[cfg(not(windows))]
fn handle(_: &tauri::WebviewWindow) -> Option<isize> {
    None
}

/// The top-level window in front at a physical desktop point.
#[cfg(windows)]
fn window_at(point: (i32, i32)) -> Option<isize> {
    use windows::Win32::Foundation::POINT;
    use windows::Win32::UI::WindowsAndMessaging::{GetAncestor, WindowFromPoint, GA_ROOT};
    // SAFETY: WindowFromPoint takes the point by value and keeps nothing.
    let hit = unsafe {
        WindowFromPoint(POINT {
            x: point.0,
            y: point.1,
        })
    };
    if hit.0.is_null() {
        return None;
    }
    // SAFETY: `hit` was just returned by the system; a stale handle only
    // makes the call return null.
    let root = unsafe { GetAncestor(hit, GA_ROOT) };
    Some(if root.0.is_null() { hit.0 } else { root.0 } as isize)
}

#[cfg(not(windows))]
fn window_at(_: (i32, i32)) -> Option<isize> {
    None
}

#[cfg(windows)]
fn is_taskbar(window: isize) -> bool {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::GetClassNameW;
    let mut name = [0u16; 64];
    // SAFETY: the buffer outlives the call; a stale handle makes it return 0.
    let length = unsafe { GetClassNameW(HWND(window as *mut _), &mut name) };
    let name = String::from_utf16_lossy(&name[..length.clamp(0, 64) as usize]);
    matches!(name.as_str(), "Shell_TrayWnd" | "Shell_SecondaryTrayWnd")
}

#[cfg(not(windows))]
fn is_taskbar(_: isize) -> bool {
    false
}

/// A window's top edge in physical desktop pixels.
#[cfg(windows)]
fn top_edge(window: isize) -> Option<i32> {
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::UI::WindowsAndMessaging::GetWindowRect;
    let mut rect = RECT::default();
    // SAFETY: the rectangle outlives the call; a stale handle makes it fail.
    unsafe { GetWindowRect(HWND(window as *mut _), &mut rect) }
        .ok()
        .map(|()| rect.top)
}

#[cfg(not(windows))]
fn top_edge(_: isize) -> Option<i32> {
    None
}

fn scale(monitor: &crate::capture_target::CaptureMonitor) -> f64 {
    if monitor.scale_factor.is_finite() && monitor.scale_factor > 0.0 {
        monitor.scale_factor
    } else {
        1.0
    }
}

/// A window's physical desktop rectangle in the monitor's logical pixels.
fn local(
    position: (i32, i32),
    size: (u32, u32),
    monitor: &crate::capture_target::CaptureMonitor,
) -> crate::config::CaptureRegion {
    let scale = scale(monitor);
    let to_logical = |value: i32| (f64::from(value) / scale).round() as i32;
    crate::config::CaptureRegion::new(
        to_logical(position.0 - monitor.bounds.x),
        to_logical(position.1 - monitor.bounds.y),
        to_logical(size.0.min(i32::MAX as u32) as i32),
        to_logical(size.1.min(i32::MAX as u32) as i32),
    )
}

#[cfg(test)]
mod window_tests {
    use super::local;
    use crate::capture_target::CaptureMonitor;
    use crate::config::CaptureRegion;

    #[test]
    fn a_point_outside_every_window_is_not_the_apps() {
        let windows = super::OwnWindows {
            windows: vec![(1, CaptureRegion::new(200, 100, 850, 625))],
            overlay: None,
            origin: (0, 0),
            scale: 1.0,
        };
        assert!(!windows.shows(150.0, 400.0));
        assert!(!windows.shows(600.0, 900.0));
    }

    #[test]
    fn a_window_is_placed_in_the_monitors_logical_pixels() {
        let monitor = CaptureMonitor {
            device_id: "display-2".into(),
            bounds: CaptureRegion::new(2560, 0, 2880, 1620),
            scale_factor: 1.5,
        };
        assert_eq!(
            local((2860, 150), (1275, 938), &monitor),
            CaptureRegion::new(200, 100, 850, 625)
        );
    }
}
