use super::Preparation;
use crate::app_state::AppState;
use crate::core_client::{subscribe_recovery, RecoveryStatus};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tracing::warn;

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
}

/// Replay the areas and face under the start/stop lock. Capture status and interruption can arrive independently.
pub(crate) async fn restore(app: AppHandle) {
    let state = app.state::<AppState>();
    let pending = state.session_lifecycle.control.lock().await;
    if !crate::overlay::is_overlay_visible(&app) {
        return;
    }
    let interrupted = matches!(&*pending, Preparation::Running(session) if !state.pipeline_clock.is_session_current(session.session_id));
    let areas = crate::sync_utils::lock_or_recover(&state.areas).snapshot();
    // Keep the watch read lock through emission so a newer transition cannot
    // reach the page before the session it belongs to.
    let status = subscribe_recovery();
    let current = status.borrow();
    let Some((event, payload)) = pending.face((!interrupted).then_some(*current)) else {
        return;
    };
    let snapshot = json!({
        "event": event, "payload": payload,
        "areas": areas, "interrupted": interrupted,
    });
    if let Err(error) = app.emit_to("overlay", "overlay-restored", snapshot) {
        warn!(%error, "Could not restore overlay state");
    }
}
