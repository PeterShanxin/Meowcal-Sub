use std::cell::Cell;
use tauri::{AppHandle, Emitter, Listener, Manager};
use tokio::sync::Mutex;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
    SetForegroundWindow,
};

use crate::app_state::AppState;
use crate::overlay::preparation::Preparation;
use crate::pipeline_session::PipelineClock;

// The hotkey, activation messages and return all run on the HWND owner thread.
thread_local! {
    static PREVIOUS: Cell<Option<Destination>> = const { Cell::new(None) };
}

#[derive(Clone, Copy, PartialEq, Debug)]
struct Destination {
    hwnd: HWND,
    thread: u32,
    process: u32,
}

impl Destination {
    fn read(hwnd: HWND) -> Option<Self> {
        let mut process = 0;
        // SAFETY: These queries accept a window that may already have closed.
        unsafe {
            if !IsWindow(Some(hwnd)).as_bool()
                || !IsWindowVisible(hwnd).as_bool()
                || IsIconic(hwnd).as_bool()
            {
                return None;
            }
            let thread = GetWindowThreadProcessId(hwnd, Some(&mut process));
            (thread != 0).then_some(Self {
                hwnd,
                thread,
                process,
            })
        }
    }
}

pub(super) fn forget() {
    PREVIOUS.set(None);
}

fn restore(overlay: HWND) {
    let Some(previous) = PREVIOUS.take() else {
        return;
    };
    // A switch away cancels the return, even if the user later clicks back.
    if Destination::read(previous.hwnd) == Some(previous)
        && unsafe { GetForegroundWindow() } == overlay
    {
        unsafe {
            let _ = SetForegroundWindow(previous.hwnd);
        }
    }
}

pub(super) fn listen(app: &AppHandle, hwnd: HWND) {
    let handle = app.clone();
    let raw = hwnd.0 as usize;
    app.listen("overlay-return-focus", move |_| {
        let _ = handle.run_on_main_thread(move || restore(HWND(raw as *mut _)));
    });
}

/// Who answers the select shortcut.
#[derive(Debug, PartialEq)]
enum Select {
    Island,
    Home,
    Nobody,
}

/// A lost display hides the overlay first, and its cleanup then holds the transition for
/// up to two seconds. So a hidden overlay leaves Select to Home before the lock is asked.
/// A message about a start or session that has ended does too: Home starts again, and the
/// player keeps the keyboard.
fn route(visible: bool, control: &Mutex<Preparation>, clock: &PipelineClock) -> Select {
    if !visible {
        return Select::Home;
    }
    match control.try_lock().as_deref() {
        Err(_) | Ok(Preparation::Opening(_)) => Select::Nobody,
        Ok(Preparation::Warming { .. }) => Select::Island,
        Ok(Preparation::Running(session)) if clock.is_session_current(session.session_id) => {
            Select::Island
        }
        Ok(_) => Select::Home,
    }
}

/// Whether the overlay consumed Select. Never waits for a transition on the UI thread.
pub(crate) fn select(app: &AppHandle) -> bool {
    let Some(window) = app.get_webview_window("overlay") else {
        return false;
    };
    let Ok(hwnd) = window.hwnd() else {
        return false;
    };
    let hwnd = HWND(hwnd.0);
    // SAFETY: This query accepts a window that may already have closed.
    let visible = unsafe { IsWindowVisible(hwnd) }.as_bool();
    let state = app.state::<AppState>();
    match route(
        visible,
        &state.session_lifecycle.control,
        &state.pipeline_clock,
    ) {
        Select::Island => enter(&window, hwnd),
        Select::Home => return false,
        Select::Nobody => {}
    }
    true
}

fn enter(window: &tauri::WebviewWindow, overlay: HWND) {
    // SAFETY: WM_HOTKEY runs on the owner thread of both app windows.
    unsafe {
        let current = GetForegroundWindow();
        if current != overlay {
            let Some(previous) = Destination::read(current) else {
                return;
            };
            super::allow_hwnd_interaction(overlay);
            if GetForegroundWindow() != current || !SetForegroundWindow(overlay).as_bool() {
                return;
            }
            PREVIOUS.set(Some(previous));
        }
    }
    if unsafe { GetForegroundWindow() } != overlay {
        forget();
        return;
    }
    // Home listens for this event too, and Tauri does not keep it to one window.
    if window.as_ref().set_focus().is_err()
        || window
            .emit_to("overlay", "translation-shortcut-invoked", "focus")
            .is_err()
    {
        restore(overlay);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{active_session::ActiveSession, config::AppConfig, ocr::ReaderStatus};

    fn running(session_id: u64) -> Preparation {
        Preparation::Running(ActiveSession::new(
            session_id,
            None,
            AppConfig::default(),
            ReaderStatus::fixture(),
        ))
    }

    #[test]
    fn home_answers_select_while_a_lost_display_is_cleaned_up() {
        let clock = PipelineClock::default();
        let control = Mutex::new(running(clock.begin_session()));
        assert_eq!(route(true, &control, &clock), Select::Island);

        // The display watch holds the transition until the capture loop has ended.
        let _cleanup = control.try_lock().unwrap();
        assert_eq!(route(false, &control, &clock), Select::Home);
        assert_eq!(route(true, &control, &clock), Select::Nobody);
    }

    #[test]
    fn home_answers_select_over_a_message_about_an_ended_session() {
        let clock = PipelineClock::default();
        let session = clock.begin_session();
        let control = Mutex::new(running(session));
        assert!(clock.interrupt_unexpected_exit(session, false));
        assert_eq!(route(true, &control, &clock), Select::Home);

        let failed = Mutex::new(Preparation::Failed {
            id: "start".into(),
            message: "ENGINE_START_FAILED".into(),
        });
        assert_eq!(route(true, &failed, &clock), Select::Home);
    }

    #[test]
    fn deactivation_discards_the_return_window() {
        PREVIOUS.set(Some(Destination {
            hwnd: HWND::default(),
            thread: 1,
            process: 2,
        }));
        forget();
        assert!(PREVIOUS.take().is_none());
    }

    #[test]
    fn missing_window_is_not_a_return_destination() {
        assert_eq!(Destination::read(HWND::default()), None);
    }
}
