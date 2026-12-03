use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{webview::PageLoadEvent, AppHandle, Manager};

static MAIN_PAGE_READY: AtomicBool = AtomicBool::new(false);
static MAIN_STARTUP_ALLOWED: AtomicBool = AtomicBool::new(false);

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

pub(crate) fn ready_to_show(geometry: &AtomicBool) -> bool {
    main_startup_allowed()
        && geometry.load(Ordering::Acquire)
        && MAIN_PAGE_READY.load(Ordering::Acquire)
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
