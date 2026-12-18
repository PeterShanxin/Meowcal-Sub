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

/// Where Meowcal's own windows sit on `monitor`, in its logical pixels. Home
/// and its other windows are full of text that is never a subtitle. The
/// overlay is left out: it has its own rule.
pub(crate) fn own_windows(
    app: &tauri::AppHandle,
    monitor: &crate::capture_target::CaptureMonitor,
) -> Vec<crate::config::CaptureRegion> {
    use tauri::Manager;
    app.webview_windows()
        .into_iter()
        .filter(|(label, _)| label != "overlay")
        .filter(|(_, window)| {
            window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false)
        })
        .filter_map(|(_, window)| {
            let position = window.outer_position().ok()?;
            let size = window.outer_size().ok()?;
            Some(local(
                (position.x, position.y),
                (size.width, size.height),
                monitor,
            ))
        })
        .collect()
}

/// A window's physical desktop rectangle in the monitor's logical pixels.
fn local(
    position: (i32, i32),
    size: (u32, u32),
    monitor: &crate::capture_target::CaptureMonitor,
) -> crate::config::CaptureRegion {
    let scale = if monitor.scale_factor.is_finite() && monitor.scale_factor > 0.0 {
        monitor.scale_factor
    } else {
        1.0
    };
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
