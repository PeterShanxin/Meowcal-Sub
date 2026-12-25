use std::cell::Cell;
use tauri::{AppHandle, Emitter, Listener, Manager};
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{
    GetForegroundWindow, GetWindowThreadProcessId, IsIconic, IsWindow, IsWindowVisible,
    SetForegroundWindow,
};

use crate::app_state::AppState;
use crate::overlay::preparation::Preparation;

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

/// Consume Select while the overlay shows a session. Never wait for a transition on the UI thread.
/// A lost display hides the overlay before the session leaves its slot, so Home opens the selector.
pub(crate) fn select(app: &AppHandle) -> bool {
    let state = app.state::<AppState>();
    match state.session_lifecycle.control.try_lock().as_deref() {
        Ok(Preparation::Idle) => return false,
        Ok(Preparation::Opening(_)) | Err(_) => return true,
        _ => {}
    }
    let Some(window) = app.get_webview_window("overlay") else {
        return false;
    };
    let Ok(hwnd) = window.hwnd() else {
        return false;
    };
    let hwnd = HWND(hwnd.0);
    // SAFETY: This query accepts a window that may already have closed.
    if !unsafe { IsWindowVisible(hwnd) }.as_bool() {
        return false;
    }
    enter(&window, hwnd);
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
    if window.as_ref().set_focus().is_err()
        || window
            .emit_to("overlay", "translation-shortcut-invoked", "select")
            .is_err()
    {
        restore(overlay);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
