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
        Some(Placement::Minimized) => {
            let _ = window.show();
            let _ = window.minimize();
        }
        Some(Placement::Front) => {
            let _ = window.show();
            let _ = window.set_focus();
        }
        Some(Placement::Behind) | None => {
            let _ = window.show();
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
