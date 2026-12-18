// =============================================================================
// UPDATE WINDOW STATE - put the main window back the way the update found it
// =============================================================================
// The installer starts the new version, and Windows does not let a process
// started that way take the foreground, so a plain show left the window behind
// whatever was active. Record where the main window was before the handoff;
// the first start of the new version restores exactly that. It comes to the
// front only if it was in front, and otherwise stays behind, minimised, or in
// the tray. Any other start keeps the normal behaviour.
// =============================================================================

use crate::sync_utils::lock_or_recover;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};
use tracing::{info, warn};

const FILE: &str = "update-window-state.json";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Placement {
    Front,
    Behind,
    Minimized,
    Tray,
}

#[derive(Debug, Serialize, Deserialize)]
struct Marker {
    version: String,
    placement: Placement,
}

static PENDING: Mutex<Option<Placement>> = Mutex::new(None);

fn marker_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join(FILE))
}

fn placement_of(visible: bool, minimized: bool, focused: bool) -> Placement {
    if !visible {
        Placement::Tray
    } else if minimized {
        Placement::Minimized
    } else if focused {
        Placement::Front
    } else {
        Placement::Behind
    }
}

/// Remember where the main window is. Called just before the installer runs.
pub fn record(app: &AppHandle) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let placement = placement_of(
        window.is_visible().unwrap_or(true),
        window.is_minimized().unwrap_or(false),
        window.is_focused().unwrap_or(false),
    );
    let marker = Marker {
        version: app.package_info().version.to_string(),
        placement,
    };
    let Some(path) = marker_path(app) else {
        return;
    };
    let written = path
        .parent()
        .map_or(Ok(()), std::fs::create_dir_all)
        .and_then(|()| {
            std::fs::write(
                &path,
                serde_json::to_vec(&marker).map_err(std::io::Error::other)?,
            )
        });
    match written {
        Ok(()) => info!(?placement, "Main window placement saved for the update"),
        Err(error) => warn!(%error, "Could not save the main window placement for the update"),
    }
}

/// Read and delete the marker at startup. Only a start of another version than
/// the one that wrote it is the update's relaunch; a failed or cancelled
/// update leaves the old version running, and its next start ignores it.
pub fn take_at_startup(app: &AppHandle) {
    let Some(path) = marker_path(app) else {
        return;
    };
    let Ok(bytes) = std::fs::read(&path) else {
        return;
    };
    let _ = std::fs::remove_file(&path);
    let placement = decide(&bytes, &app.package_info().version.to_string());
    if let Some(placement) = placement {
        info!(
            ?placement,
            "Restoring the main window as the update found it"
        );
    }
    *lock_or_recover(&PENDING) = placement;
}

fn decide(bytes: &[u8], running: &str) -> Option<Placement> {
    let marker: Marker = serde_json::from_slice(bytes).ok()?;
    (marker.version != running).then_some(marker.placement)
}

/// Show the main window for the first time in this process.
pub fn present<R: Runtime>(window: &WebviewWindow<R>) {
    match lock_or_recover(&PENDING).take() {
        Some(Placement::Tray) => {}
        Some(Placement::Minimized) => show_in_background(window, true),
        Some(Placement::Front) => {
            let _ = window.show();
            let _ = window.set_focus();
        }
        Some(Placement::Behind) => show_in_background(window, false),
        None => {
            let _ = window.show();
        }
    }
}

/// Show the window without keeping the foreground from the app the user is
/// in. Tao always shows with SW_SHOW, and every later style change on a
/// visible window shows it again the same way, so whenever Windows lets this
/// process take the foreground the window becomes active. Note who was in
/// front just before the show; if the show took the foreground, hand it back
/// while this process still may, then minimise or sit directly beneath.
#[cfg(windows)]
fn show_in_background<R: Runtime>(window: &WebviewWindow<R>, minimize: bool) {
    let Ok(handle) = window.hwnd() else {
        show_plainly(window, minimize);
        return;
    };
    let ours = handle.0 as isize;
    let target = window.clone();
    let scheduled = window.run_on_main_thread(move || {
        let ours = windows::Win32::Foundation::HWND(ours as *mut _);
        let previous = foreground::current();
        let _ = target.show();
        foreground::give_back(ours, previous);
        if minimize {
            let _ = target.minimize();
            foreground::give_back(ours, previous);
        } else {
            foreground::stay_beneath(ours);
        }
    });
    if scheduled.is_err() {
        show_plainly(window, minimize);
    }
}

#[cfg(not(windows))]
fn show_in_background<R: Runtime>(window: &WebviewWindow<R>, minimize: bool) {
    show_plainly(window, minimize);
}

fn show_plainly<R: Runtime>(window: &WebviewWindow<R>, minimize: bool) {
    let _ = window.show();
    if minimize {
        let _ = window.minimize();
    }
}

#[cfg(windows)]
mod foreground {
    use tracing::warn;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindowLongPtrW, IsWindowVisible, SetForegroundWindow, SetWindowPos,
        GWL_EXSTYLE, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WS_EX_TOPMOST,
    };

    // SAFETY (all three): plain Win32 queries, foreground and z-order calls
    // made on the window's owner thread; a stale handle only makes a call fail.

    pub(super) fn current() -> HWND {
        unsafe { GetForegroundWindow() }
    }

    /// Return the foreground to the window that had it before our show, if
    /// ours took it. Only the foreground process may do this, so it runs
    /// straight after the call that took it.
    pub(super) fn give_back(ours: HWND, previous: HWND) {
        unsafe {
            if previous.is_invalid() || previous == ours || !IsWindowVisible(previous).as_bool() {
                return;
            }
            let now = GetForegroundWindow();
            if now != previous && (now == ours || now.is_invalid()) {
                let _ = SetForegroundWindow(previous);
            }
        }
    }

    /// Put ours directly beneath the foreground window, where the update
    /// found it. A topmost foreground window is already above it, and placing
    /// it after one would make it topmost too.
    pub(super) fn stay_beneath(ours: HWND) {
        unsafe {
            let foreground = GetForegroundWindow();
            if foreground.is_invalid() || foreground == ours {
                return;
            }
            if GetWindowLongPtrW(foreground, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0 != 0 {
                return;
            }
            if let Err(error) = SetWindowPos(
                ours,
                Some(foreground),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            ) {
                warn!(%error, "Could not keep the main window behind the active app");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{decide, placement_of, Marker, Placement};

    #[test]
    fn placement_follows_what_the_user_saw() {
        assert_eq!(placement_of(true, false, true), Placement::Front);
        assert_eq!(placement_of(true, false, false), Placement::Behind);
        assert_eq!(placement_of(true, true, false), Placement::Minimized);
        assert_eq!(placement_of(false, false, false), Placement::Tray);
        // A hidden window can report stale focus; the tray wins.
        assert_eq!(placement_of(false, true, true), Placement::Tray);
    }

    #[test]
    fn only_the_new_version_restores_the_placement() {
        let marker = serde_json::to_vec(&Marker {
            version: "0.17.0".into(),
            placement: Placement::Front,
        })
        .unwrap();
        assert_eq!(decide(&marker, "0.17.1"), Some(Placement::Front));
        // The update failed and the same version started again.
        assert_eq!(decide(&marker, "0.17.0"), None);
        assert_eq!(decide(b"not json", "0.17.1"), None);
    }

    #[test]
    fn the_marker_names_each_placement_plainly() {
        let marker = Marker {
            version: "0.17.0".into(),
            placement: Placement::Tray,
        };
        assert_eq!(
            serde_json::to_string(&marker).unwrap(),
            r#"{"version":"0.17.0","placement":"tray"}"#
        );
    }
}
