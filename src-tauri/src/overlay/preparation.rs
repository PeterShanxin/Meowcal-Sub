//! A prepared start holds its selected surface while Core warms outside the lifecycle lock.
use crate::app_state::AppState;
use crate::capture_target::{CaptureMonitor, CaptureSelection, TargetError};
use crate::display_session;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Default)]
pub struct Preparation(Option<(String, CaptureSelection)>);

impl Preparation {
    pub fn clear(&mut self) {
        self.0 = None;
    }

    fn cancel(&mut self, id: &str) -> bool {
        if self.selection(id).is_err() {
            return false;
        }
        self.clear();
        true
    }

    fn consume(&mut self, id: &str, live: CaptureSelection) -> Result<CaptureSelection, String> {
        if self.selection(id)? != &live {
            return Err(TargetError::ExpiredSelection.to_string());
        }
        self.clear();
        Ok(live)
    }

    fn selection(&self, id: &str) -> Result<&CaptureSelection, String> {
        self.0
            .as_ref()
            .filter(|(key, _)| key == id)
            .map(|(_, selection)| selection)
            .ok_or_else(|| TargetError::ExpiredSelection.to_string())
    }
}

async fn show(app: &AppHandle, selection: &CaptureSelection) -> Result<(), String> {
    if let Err(error) = super::show_overlay(app, selection).await {
        let _ = super::hide_overlay(app);
        return Err(error);
    }
    Ok(())
}

pub async fn fold(app: &AppHandle) -> Result<(), String> {
    let _ = app.emit("overlay-visibility", false);
    tokio::time::sleep(Duration::from_millis(300)).await;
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
) -> Result<(), String> {
    state.startup_gate.wait_until_ready().await?;
    let mut pending = state.session_lifecycle.control.lock().await;
    if state.is_translation_running() {
        return Err("Translation is already running".into());
    }
    state.session_lifecycle.wait_stopped().await?;
    pending.clear();
    let selection = display_session::for_start(&app, &state, shortcut_monitor)?;
    show(&app, &selection).await?;
    if let Err(error) = app.emit(
        "overlay-preparing",
        serde_json::json!({"requestId": request_id}),
    ) {
        let _ = super::hide_overlay(&app);
        return Err(error.to_string());
    }
    pending.0 = Some((request_id, selection));
    Ok(())
}

#[tauri::command]
pub async fn cancel_translation_preparation(
    app: AppHandle,
    state: State<'_, AppState>,
    request_id: String,
) -> Result<(), String> {
    let mut pending = state.session_lifecycle.control.lock().await;
    if pending.cancel(&request_id) {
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
) -> Result<CaptureSelection, String> {
    if let Some(id) = id {
        let selected = pending.selection(id)?;
        let live = display_session::for_start(app, state, Some(selected.monitor.clone()))?;
        return pending.consume(id, live);
    }
    let selected = display_session::for_start(app, state, monitor)?;
    show(app, &selected).await?;
    pending.clear();
    Ok(selected)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::CaptureRegion;

    #[test]
    fn only_the_current_preparation_can_use_its_selected_display() {
        let region = CaptureRegion::new(4, 5, 80, 40);
        let monitor = CaptureMonitor {
            device_id: "external".into(),
            bounds: CaptureRegion::new(-800, 0, 800, 600),
            scale_factor: 1.25,
        };
        let selection = CaptureSelection { region, monitor };
        let mut pending = Preparation(Some(("new".into(), selection.clone())));
        let mut moved = selection.clone();
        moved.region.x += 1;
        assert!(pending.consume("new", moved).is_err());
        assert!(pending.consume("old", selection.clone()).is_err());
        assert!(!pending.cancel("old"));
        assert_eq!(pending.selection("new").unwrap(), &selection);
        assert_eq!(
            pending.consume("new", selection.clone()).unwrap(),
            selection
        );
        assert!(pending.consume("new", selection.clone()).is_err());
        pending.0 = Some(("cancel".into(), selection.clone()));
        assert!(pending.cancel("cancel"));
        assert!(pending.consume("cancel", selection).is_err());
    }
}
