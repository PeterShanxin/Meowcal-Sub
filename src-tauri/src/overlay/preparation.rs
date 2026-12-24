//! Start, Cancel, failure and Stop commit under SessionLifecycle.control.
use crate::active_session::{ActiveSession, StartedSession};
use crate::app_state::AppState;
use crate::capture::DeviceWarmup;
use crate::capture_target::{CaptureMonitor, CaptureSelection, StartAreas, TargetError};
use crate::display_session;
use crate::pipeline_session::PipelineClock;
use serde::Serialize;
use serde_json::{json, Value};
use std::future::Future;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Mutex;
use tracing::warn;

/// Allow the 260 ms WebView frame fade and island collapse to finish before native hide.
pub const OVERLAY_FOLD_GRACE: Duration = Duration::from_millis(300);
/// Allow the island's goodbye after an in-place exit (`island-farewell.ts`) to finish.
pub const OVERLAY_FAREWELL_GRACE: Duration = Duration::from_millis(3500);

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
pub(crate) fn cancelled() -> StartError {
    StartError::Cancelled {
        code: StartCode::PreparationCancelled,
    }
}

#[derive(Default)]
pub enum Preparation {
    #[default]
    Idle,
    Opening(String),
    Warming {
        id: String,
        selected: CaptureSelection,
        device: Option<DeviceWarmup>,
        since: Instant,
    },
    Failed {
        id: String,
        message: String,
    },
    Running(ActiveSession),
}
impl Preparation {
    pub fn clear(&mut self) {
        *self = Self::Idle;
    }

    fn reserve(&mut self, id: &str) {
        *self = Self::Opening(id.to_owned());
    }

    fn opening(&self, id: &str) -> Result<(), StartError> {
        matches!(self, Self::Opening(current) if current == id)
            .then_some(())
            .ok_or_else(cancelled)
    }

    async fn cancel(
        &mut self,
        id: &str,
        dismiss: impl Future<Output = Result<(), String>>,
    ) -> Result<bool, String> {
        if !matches!(self, Self::Warming {id: current, ..} if current == id) {
            return Ok(false);
        }
        self.clear();
        dismiss.await.map(|()| true)
    }

    pub(crate) async fn home_reloaded(&mut self, fold: impl Future<Output = Result<(), String>>) {
        if matches!(self, Self::Opening(_) | Self::Warming { .. }) {
            self.clear();
            if let Err(error) = fold.await {
                warn!(%error, "Could not fold abandoned preparation");
            }
        }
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
        live: Option<CaptureSelection>,
        validate: impl FnOnce(&CaptureSelection) -> Result<(), String>,
        overlay: &impl PreparationOverlay,
    ) -> Result<CaptureSelection, StartError> {
        let selected = self.selected(id)?;
        let result = match live {
            Some(live) if &live == selected => validate(&live).map(|()| live),
            _ => Err(TargetError::ExpiredSelection.to_string()),
        };
        match result {
            Ok(live) => {
                self.clear();
                Ok(live)
            }
            Err(message) => {
                self.publish_failure(overlay, id, &message);
                Err(message.into())
            }
        }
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
            Self::Running(session) => Some(("overlay-session-started", json!(session.info()))),
            _ => None,
        }
    }

    pub(crate) fn publish_failure(
        &mut self,
        overlay: &impl PreparationOverlay,
        id: &str,
        message: &str,
    ) -> bool {
        if self.selected(id).is_err() {
            return false;
        }
        *self = Self::Failed {
            id: id.to_owned(),
            message: message.to_owned(),
        };
        if !overlay.announce_failure(id, message) {
            self.clear();
            overlay.hide_overlay();
        }
        true
    }

    pub(crate) fn started(
        &mut self,
        overlay: &impl PreparationOverlay,
        clock: &PipelineClock,
        session: ActiveSession,
    ) -> Result<(), StartError> {
        if let Err(message) = overlay.announce_start(&session.info()) {
            clock.invalidate_session();
            self.clear();
            overlay.hide_overlay();
            return Err(message.into());
        }
        *self = Self::Running(session);
        Ok(())
    }
}

pub(crate) trait PreparationOverlay {
    fn announce_start(&self, session: &StartedSession) -> Result<(), String>;
    fn announce_failure(&self, id: &str, message: &str) -> bool;
    fn hide_overlay(&self);
}

impl PreparationOverlay for AppHandle {
    fn announce_start(&self, session: &StartedSession) -> Result<(), String> {
        self.emit("overlay-session-started", session)
            .map_err(|e| e.to_string())
    }

    fn announce_failure(&self, id: &str, message: &str) -> bool {
        let state = self.state::<AppState>();
        crate::sync_utils::lock_or_recover(&state.overlay_liveness).can_present(Instant::now())
            && self
                .emit(
                    "overlay-preparation-failed",
                    json!({"requestId":id,"message":message}),
                )
                .inspect_err(|error| warn!(%error, "Could not publish preparation failure"))
                .is_ok()
    }

    fn hide_overlay(&self) {
        if let Err(error) = super::hide_overlay(self) {
            warn!(%error, "Could not hide overlay");
        }
    }
}

pub async fn fold(app: &AppHandle) -> Result<(), String> {
    fold_after(app, OVERLAY_FOLD_GRACE).await
}

pub async fn fold_after(app: &AppHandle, grace: Duration) -> Result<(), String> {
    let _ = app.emit("overlay-visibility", false);
    tokio::time::sleep(grace).await;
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
    areas: Option<StartAreas>,
) -> Result<(), StartError> {
    let _activity = crate::core_client::idle::activity();
    prepare(
        &state.session_lifecycle.control,
        &request_id,
        || state.is_translation_running(),
        state.startup_gate.wait_until_ready(),
        async {
            state.session_lifecycle.wait_stopped().await?;
            let selected = display_session::for_start(&app, &state, shortcut_monitor, areas)?;
            super::show_overlay(&app, &selected).await?;
            app.emit("overlay-preparing", json!({"requestId": request_id}))
                .map_err(|e| e.to_string())?;
            Ok((selected, DeviceWarmup::begin()))
        },
        || app.hide_overlay(),
    )
    .await
}

async fn prepare(
    control: &Mutex<Preparation>,
    request_id: &str,
    running: impl FnOnce() -> bool,
    gate: impl Future<Output = Result<(), String>>,
    open: impl Future<Output = Result<(CaptureSelection, DeviceWarmup), String>>,
    hide: impl FnOnce(),
) -> Result<(), StartError> {
    {
        let mut pending = control.lock().await;
        if running() {
            return Err("Translation is already running".to_owned().into());
        }
        pending.reserve(request_id);
    }
    // Stop and a replacement prepare may both win while settings are loading.
    let ready = gate.await;
    let mut pending = control.lock().await;
    pending.opening(request_id)?;
    let (selected, device) = match ready {
        Ok(()) => open.await,
        Err(error) => Err(error),
    }
    .inspect_err(|_| {
        pending.clear();
        hide();
    })?;
    *pending = Preparation::Warming {
        id: request_id.to_owned(),
        selected,
        device: Some(device),
        since: Instant::now(),
    };
    Ok(())
}

#[tauri::command]
pub async fn cancel_translation_preparation(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: String,
) -> Result<bool, String> {
    let mut pending = state.session_lifecycle.control.lock().await;
    pending
        .cancel(&request_id, async {
            let folded = fold(&app).await;
            if let Err(error) = app.emit(
                "translation-preparation-cancelled",
                json!({"requestId": request_id}),
            ) {
                warn!(%error, "Could not notify Home of the cancelled preparation");
            }
            folded
        })
        .await
}

#[tauri::command]
pub async fn fail_translation_preparation(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: String,
    message: String,
) -> Result<bool, String> {
    let mut pending = state.session_lifecycle.control.lock().await;
    Ok(pending.publish_failure(&app, &request_id, &message))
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
    areas: Option<StartAreas>,
) -> Result<CaptureSelection, StartError> {
    let _activity = crate::core_client::idle::activity();
    if let Some(id) = id {
        return pending.consume(
            id,
            state.session_anchor(),
            |selected| {
                selected
                    .validate_start(&selected.monitor, &crate::display_monitor::available(app)?)
                    .map_err(|e| e.to_string())
            },
            app,
        );
    }
    if state.is_translation_running() {
        return Err("Translation is already running".to_owned().into());
    }
    state.session_lifecycle.wait_stopped().await?;
    let selected = display_session::for_start(app, state, monitor, areas)?;
    pending.clear();
    super::show_overlay(app, &selected)
        .await
        .inspect_err(|_| app.hide_overlay())?;
    Ok(selected)
}

/// Replay the areas and face under the start/stop lock. Capture status and interruption can arrive independently.
pub(crate) async fn restore(app: AppHandle) {
    let state = app.state::<AppState>();
    let pending = state.session_lifecycle.control.lock().await;
    // A reloaded notice has no capture to restore and no renderer timer left.
    if matches!(&*pending, Preparation::Running(_)) && state.session_anchor().is_none() {
        let _ = super::hide_overlay(&app);
        return;
    }
    let Some((event, payload)) = pending.face() else {
        return;
    };
    if !super::is_overlay_visible(&app) {
        return;
    }
    let interrupted = matches!(&*pending, Preparation::Running(session) if !state.pipeline_clock.is_session_current(session.session_id));
    let areas = crate::sync_utils::lock_or_recover(&state.areas).snapshot();
    let snapshot = json!({
        "event": event, "payload": payload,
        "areas": areas, "interrupted": interrupted,
    });
    if let Err(error) = app.emit_to("overlay", "overlay-restored", snapshot) {
        warn!(%error, "Could not restore overlay state");
    }
}

#[cfg(test)]
#[path = "preparation_tests.rs"]
mod tests;
