use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::{
    webview::PageLoadEvent, AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow,
};

static MAIN_PAGE_READY: AtomicBool = AtomicBool::new(false);
static MAIN_STARTUP_ALLOWED: AtomicBool = AtomicBool::new(false);
static RESTORED: OnceLock<Placement> = OnceLock::new();
pub(crate) const STABLE_FOR: Duration = Duration::from_millis(25);
type Bounds = (PhysicalSize<u32>, PhysicalPosition<i32>);

#[derive(Clone, Copy)]
pub(crate) struct Placement {
    at: Instant,
    bounds: Option<Bounds>,
}

impl Placement {
    pub(crate) fn read(window: &WebviewWindow) -> Self {
        let bounds = window
            .inner_size()
            .ok()
            .zip(window.outer_position().ok())
            .filter(|(size, pos)| {
                crate::window_lifecycle::is_onscreen_geometry(size.width, size.height, pos.x, pos.y)
            });
        Self {
            at: Instant::now(),
            bounds,
        }
    }

    /// Keep the newest observation even if the pair was too close
    /// together to establish stability or the window could not be read.
    pub(crate) fn advance(&mut self, next: Self) -> (Option<Bounds>, Option<Bounds>) {
        let last = std::mem::replace(self, next);
        let previous = last
            .bounds
            .filter(|_| next.at.duration_since(last.at) >= STABLE_FOR);
        (previous, next.bounds)
    }
}

/// Start the stability check while Home is still hidden. A failed read still
/// completes restoration, but the show loop must get two valid readings.
pub(crate) fn restored(window: &WebviewWindow) {
    let _ = RESTORED.set(Placement::read(window));
}

pub fn main_startup_allowed() -> bool {
    MAIN_STARTUP_ALLOWED.load(Ordering::Acquire)
}

pub(crate) fn main_page_load(app: &AppHandle, event: PageLoadEvent) {
    match event {
        PageLoadEvent::Started => {
            if let Some(state) = app.try_state::<crate::app_state::AppState>() {
                state.session_lifecycle.update.cancel();
            }
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let state = app.state::<crate::app_state::AppState>();
                let mut pending = state.session_lifecycle.control.lock().await;
                pending
                    .home_reloaded(crate::overlay::preparation::fold(&app))
                    .await;
            });
        }
        PageLoadEvent::Finished => {
            MAIN_PAGE_READY.store(true, Ordering::Release);
            crate::window_lifecycle::show_main_if_ready(app);
        }
    }
}

pub(crate) fn ready_to_show() -> Option<Placement> {
    if !main_startup_allowed() || !MAIN_PAGE_READY.load(Ordering::Acquire) {
        return None;
    }
    RESTORED.get().copied()
}

#[tauri::command]
pub fn show_main_after_setup(app: AppHandle) {
    MAIN_STARTUP_ALLOWED.store(true, Ordering::Release);
    crate::window_lifecycle::show_main_if_ready(&app);
}

#[tauri::command]
pub fn quit_initial_setup(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn showing_home_needs_two_valid_matching_readings_at_least_25_ms_apart() {
        let at = Instant::now();
        let read = |ms, width, x| Placement {
            at: at + Duration::from_millis(ms),
            bounds: Some((PhysicalSize::new(width, 600), PhysicalPosition::new(x, 50))),
        };
        let first = read(0, 800, -900);
        let stable = |mut last: Placement, next| {
            let (previous, current) = last.advance(next);
            current.is_some() && current == previous
        };
        assert!(!stable(first, read(24, 800, -900)));
        assert!(stable(first, read(25, 800, -900)));
        assert!(!stable(first, read(100, 801, -900)));
        assert!(!stable(first, read(100, 800, -899)));
        let missing = Placement { at, bounds: None };
        assert!(!stable(missing, read(100, 800, -900)));
        assert!(!stable(
            missing,
            Placement {
                at: at + STABLE_FOR,
                bounds: None
            }
        ));
    }

    #[test]
    fn compare_only_the_last_two_samples_even_after_a_short_or_failed_read() {
        let start = Instant::now();
        let bounds = (PhysicalSize::new(800, 600), PhysicalPosition::new(-900, 50));
        let sample = |ms, bounds| Placement {
            at: start + Duration::from_millis(ms),
            bounds,
        };
        let visible = Some(bounds);
        let mut last = sample(0, visible);
        assert_eq!(last.advance(sample(24, visible)), (None, visible));
        assert_eq!(last.advance(sample(25, visible)), (None, visible));
        assert_eq!(last.advance(sample(50, None)), (visible, None));
        assert_eq!(last.advance(sample(75, visible)), (None, visible));
        assert_eq!(last.advance(sample(100, visible)), (visible, visible));
    }
}
