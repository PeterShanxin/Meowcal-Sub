//! Start, Cancel, failure and Stop commit under SessionLifecycle.control.
use crate::app_state::AppState;
use crate::capture_target::{CaptureMonitor, CaptureSelection, TargetError};
use crate::config::CaptureRegion;
use crate::display_session;
use crate::pipeline_session::PipelineClock;
use serde::Serialize;
use serde_json::{json, Value};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tracing::warn;

/// Allow the 260 ms WebView frame fade and island collapse to finish before native hide.
const OVERLAY_FOLD_GRACE: Duration = Duration::from_millis(300);

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum StartCode {
    PreparationCancelled,
}

// Preserve the existing IPC strings for actionable errors and direct starts.
#[derive(Debug, PartialEq, Serialize)]
#[serde(untagged)]
pub enum StartError {
    Cancelled { code: StartCode },
    Message(String),
}
impl From<String> for StartError {
    fn from(message: String) -> Self {
        Self::Message(message)
    }
}
fn cancelled() -> StartError {
    StartError::Cancelled {
        code: StartCode::PreparationCancelled,
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartedSession {
    pub session_id: u64,
    pub request_id: Option<String>,
    pub source_language: String,
    pub target_language: String,
}

#[derive(Default)]
pub enum Preparation {
    #[default]
    Idle,
    Opening(String),
    Warming {
        id: String,
        selected: CaptureSelection,
        since: Instant,
    },
    Failed {
        id: String,
        region: CaptureRegion,
        message: String,
    },
    Running(StartedSession),
}
impl Preparation {
    pub fn clear(&mut self) {
        *self = Self::Idle;
    }

    fn reserve(&mut self, id: &str) {
        *self = Self::Opening(id.to_owned());
    }

    fn opening(&self, id: &str) -> Result<(), StartError> {
        if matches!(self, Self::Opening(current) if current == id) {
            Ok(())
        } else {
            Err(cancelled())
        }
    }

    fn cancel(&mut self, id: &str) -> bool {
        if !matches!(self, Self::Opening(current) | Self::Warming {id: current, ..} if current == id)
        {
            return false;
        }
        self.clear();
        true
    }

    fn selected(&self, id: &str) -> Result<&CaptureSelection, StartError> {
        match self {
            Self::Warming {
                id: current,
                selected,
                ..
            } if current == id => Ok(selected),
            _ => Err(cancelled()),
        }
    }

    fn consume(
        &mut self,
        id: &str,
        live: CaptureSelection,
    ) -> Result<CaptureSelection, StartError> {
        if self.selected(id)? != &live {
            return Err(TargetError::ExpiredSelection.to_string().into());
        }
        self.clear();
        Ok(live)
    }

    fn fail(&mut self, id: &str, message: &str) -> bool {
        let Ok(selected) = self.selected(id) else {
            return false;
        };
        *self = Self::Failed {
            id: id.to_owned(),
            region: selected.region,
            message: message.to_owned(),
        };
        true
    }

    fn face(&self) -> Option<(&'static str, Value)> {
        match self {
            Self::Warming { id, since, .. } => Some((
                "overlay-preparing",
                json!({"requestId": id, "elapsedMs": since.elapsed().as_millis() as u64}),
            )),
            Self::Failed { id, message, .. } => Some((
                "overlay-preparation-failed",
                json!({"requestId": id, "message": message}),
            )),
            Self::Running(session) => Some(("overlay-session-started", json!(session))),
            _ => None,
        }
    }

    fn publish_failure(&mut self, app: &AppHandle, id: &str, message: &str) -> bool {
        if !self.fail(id, message) {
            return false;
        }
        let state = app.state::<AppState>();
        if !crate::sync_utils::lock_or_recover(&state.overlay_liveness).can_present(Instant::now())
        {
            self.hide(app);
        } else if let Err(error) = app.emit(
            "overlay-preparation-failed",
            json!({"requestId":id,"message":message}),
        ) {
            warn!(%error, "Could not publish preparation failure");
            self.hide(app);
        }
        true
    }

    fn hide(&mut self, app: &AppHandle) {
        self.clear();
        if let Err(error) = super::hide_overlay(app) {
            warn!(%error, "Could not hide overlay");
        }
    }

    pub(crate) fn started(
        &mut self,
        app: &AppHandle,
        clock: &PipelineClock,
        session: StartedSession,
    ) -> Result<(), StartError> {
        let announced = app
            .emit("overlay-session-started", &session)
            .map_err(|e| e.to_string());
        self.finish_announcement(clock, session, announced)
            .inspect_err(|_| self.hide(app))
    }

    fn finish_announcement(
        &mut self,
        clock: &PipelineClock,
        session: StartedSession,
        announced: Result<(), String>,
    ) -> Result<(), StartError> {
        if let Err(message) = announced {
            clock.invalidate_session();
            self.clear();
            return Err(message.into());
        }
        *self = Self::Running(session);
        Ok(())
    }
}

pub async fn fold(app: &AppHandle) -> Result<(), String> {
    let _ = app.emit("overlay-visibility", false);
    tokio::time::sleep(OVERLAY_FOLD_GRACE).await;
    app.get_webview_window("overlay")
        .ok_or("Overlay window not found")?
        .hide()
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn prepare_translation(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: String,
    shortcut_monitor: Option<CaptureMonitor>,
) -> Result<(), StartError> {
    {
        let mut pending = state.session_lifecycle.control.lock().await;
        if state.is_translation_running() {
            return Err("Translation is already running".to_owned().into());
        }
        pending.reserve(&request_id);
    }
    // Stop and a replacement prepare may both win while settings are loading.
    let ready = state.startup_gate.wait_until_ready().await;
    let mut pending = state.session_lifecycle.control.lock().await;
    pending.opening(&request_id)?;
    let result = async {
        ready?;
        state.session_lifecycle.wait_stopped().await?;
        let selected = display_session::for_start(&app, &state, shortcut_monitor)?;
        super::show_overlay(&app, &selected).await?;
        app.emit("overlay-preparing", json!({"requestId": request_id}))
            .map_err(|e| e.to_string())?;
        Ok::<_, String>(selected)
    }
    .await;
    match result {
        Ok(selected) => {
            *pending = Preparation::Warming {
                id: request_id,
                selected,
                since: Instant::now(),
            };
            Ok(())
        }
        Err(error) => {
            pending.hide(&app);
            Err(error.into())
        }
    }
}

#[tauri::command]
pub async fn cancel_translation_preparation(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: String,
) -> Result<bool, String> {
    let mut pending = state.session_lifecycle.control.lock().await;
    if !pending.cancel(&request_id) {
        return Ok(false);
    }
    let folded = fold(&app).await;
    if let Err(error) = app.emit(
        "translation-preparation-cancelled",
        json!({"requestId": request_id}),
    ) {
        warn!(%error, "Could not notify Home of the cancelled preparation");
    }
    folded.map(|()| true)
}

#[tauri::command]
pub async fn fail_translation_preparation(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: String,
    message: String,
) -> Result<bool, String> {
    Ok(state
        .session_lifecycle
        .control
        .lock()
        .await
        .publish_failure(&app, &request_id, &message))
}

/// Fullscreen crops can leave no legal location for a dismissible failure.
#[tauri::command]
pub async fn dismiss_preparation_failure(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: String,
) -> Result<(), String> {
    let mut pending = state.session_lifecycle.control.lock().await;
    if matches!(&*pending, Preparation::Failed {id,..} if *id == request_id) {
        pending.clear();
        fold(&app).await?;
    }
    Ok(())
}

pub(crate) async fn for_capture(
    app: &AppHandle,
    state: &AppState,
    pending: &mut Preparation,
    id: Option<&str>,
    monitor: Option<CaptureMonitor>,
) -> Result<CaptureSelection, StartError> {
    if let Some(id) = id {
        let selected = pending.selected(id)?;
        let result = if state.current_capture_selection().as_ref() != Some(selected) {
            Err(TargetError::ExpiredSelection.to_string().into())
        } else {
            display_session::for_start(app, state, Some(selected.monitor.clone()))
                .map_err(StartError::from)
                .and_then(|live| pending.consume(id, live))
        };
        if let Err(StartError::Message(message)) = &result {
            pending.publish_failure(app, id, message);
        }
        return result;
    }
    state.startup_gate.wait_until_ready().await?;
    if state.is_translation_running() {
        return Err("Translation is already running".to_owned().into());
    }
    state.session_lifecycle.wait_stopped().await?;
    let selected = display_session::for_start(app, state, monitor)?;
    if let Err(error) = super::show_overlay(app, &selected).await {
        pending.hide(app);
        return Err(error.into());
    }
    pending.clear();
    Ok(selected)
}

/// Replay a single consistent view after listeners register. Live lifecycle events use the same lock.
pub(crate) async fn restore(app: AppHandle) {
    let state = app.state::<AppState>();
    let pending = state.session_lifecycle.control.lock().await;
    let Some((event, payload)) = pending.face() else {
        return;
    };
    if !super::is_overlay_visible(&app) {
        return;
    }
    let interrupted = matches!(&*pending, Preparation::Running(session) if !state.pipeline_clock.is_session_current(session.session_id));
    let region = match &*pending {
        Preparation::Warming { selected, .. } => Some(selected.region),
        Preparation::Failed { region, .. } => Some(*region),
        _ => state.current_capture_region(),
    };
    let snapshot = json!({
        "event": event, "payload": payload,
        "region": region, "interrupted": interrupted,
    });
    if let Err(error) = app.emit_to("overlay", "overlay-restored", snapshot) {
        warn!(%error, "Could not restore overlay state");
    }
}

#[cfg(test)]
#[path = "preparation_tests.rs"]
mod tests;
