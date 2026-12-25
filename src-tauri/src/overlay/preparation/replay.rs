use super::Preparation;
use crate::core_client::{subscribe_recovery, RecoveryStatus};
use crate::{app_state::AppState, overlay, sync_utils::lock_or_recover};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

impl Preparation {
    pub(super) fn face(&self, recovery: Option<RecoveryStatus>) -> Option<(&'static str, Value)> {
        match self {
            Self::Warming { id, since, .. } => Some((
                "overlay-preparing",
                json!({"requestId": id, "elapsedMs": since.elapsed().as_millis() as u64}),
            )),
            Self::Failed { id, message, .. } => Some((
                "overlay-preparation-failed",
                json!({"requestId": id, "message": message}),
            )),
            Self::Running(session) => {
                let mut payload = json!(session.info());
                if let Some(state) =
                    recovery.filter(|state| !matches!(state, RecoveryStatus::Ready))
                {
                    payload["recovery"] = json!(state);
                }
                Some(("overlay-session-started", payload))
            }
            _ => None,
        }
    }

    pub(crate) fn replay(&self, state: &AppState, recovery: RecoveryStatus) -> Option<Value> {
        let interrupted = match self {
            Self::Running(session) => {
                // A failed language change stops capture but keeps the selected screen.
                state.session_anchor()?;
                !state.pipeline_clock.is_session_current(session.session_id)
            }
            _ => false,
        };
        let (event, payload) = self.face((!interrupted).then_some(recovery))?;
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
    // Keep the watch read lock through emission so a newer transition cannot
    // reach the page before the session it belongs to.
    let status = subscribe_recovery();
    let current = status.borrow();
    if let Some(snapshot) = pending.replay(&state, *current) {
        if let Err(error) = app.emit_to("overlay", "overlay-restored", snapshot) {
            tracing::warn!(%error, "Could not restore overlay state");
        }
    } else if matches!(&*pending, Preparation::Running(_)) {
        // A reloaded notice has no capture to restore and no renderer timer left.
        let _ = overlay::hide_overlay(&app);
    }
}
