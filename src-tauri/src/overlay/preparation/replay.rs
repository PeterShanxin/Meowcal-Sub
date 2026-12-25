use super::Preparation;
use crate::{app_state::AppState, overlay, sync_utils::lock_or_recover};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

impl Preparation {
    pub(crate) fn replay(&self, state: &AppState) -> Option<Value> {
        let (event, payload) = self.face()?;
        let interrupted = match self {
            Self::Running(session) => {
                // A failed language change stops capture but keeps the selected screen.
                state.session_anchor()?;
                !state.pipeline_clock.is_session_current(session.session_id)
            }
            _ => false,
        };
        let areas = lock_or_recover(&state.areas).snapshot();
        Some(json!({
            "event": event, "payload": payload,
            "areas": areas, "interrupted": interrupted,
        }))
    }
}

/// Replay the areas and face under the start/stop lock. Capture status and interruption can arrive independently.
pub(crate) async fn restore(app: AppHandle) {
    let state = app.state::<AppState>();
    let pending = state.session_lifecycle.control.lock().await;
    if !overlay::is_overlay_visible(&app) {
        return;
    }
    if let Some(snapshot) = pending.replay(&state) {
        if let Err(error) = app.emit_to("overlay", "overlay-restored", snapshot) {
            tracing::warn!(%error, "Could not restore overlay state");
        }
    } else if matches!(&*pending, Preparation::Running(_)) {
        // A reloaded notice has no capture to restore and no renderer timer left.
        let _ = overlay::hide_overlay(&app);
    }
}
