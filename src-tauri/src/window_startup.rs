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

#[derive(Clone, Copy)]
pub(crate) struct Placement {
    at: Instant,
    bounds: Option<(PhysicalSize<u32>, PhysicalPosition<i32>)>,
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

    pub(crate) fn stable_since(&self, previous: &Self) -> bool {
        self.bounds.is_some()
            && self.bounds == previous.bounds
            && self.at.duration_since(previous.at) >= STABLE_FOR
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
        assert!(!read(24, 800, -900).stable_since(&first));
        assert!(read(25, 800, -900).stable_since(&first));
        assert!(!read(100, 801, -900).stable_since(&first));
        assert!(!read(100, 800, -899).stable_since(&first));
        let missing = Placement { at, bounds: None };
        assert!(!read(100, 800, -900).stable_since(&missing));
        assert!(!Placement {
            at: at + STABLE_FOR,
            bounds: None
        }
        .stable_since(&missing));
    }
}
