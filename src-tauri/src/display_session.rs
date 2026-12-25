//! Bind selection and translation to one display. Moving Home during a running
//! session does not move capture; losing the bound surface ends the session.

use crate::app_state::AppState;
use crate::capture_target::{CaptureMonitor, CaptureSelection, StartAreas, TargetError};
use crate::config::CaptureRegion;
use crate::display_monitor;
use crate::sync_utils::lock_or_recover;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tokio::sync::watch;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DisplayContext {
    pub multiple_displays: bool,
    pub region: Option<CaptureRegion>,
    /// The last session left areas on this display that a new one can use.
    pub last_areas: bool,
    /// Windows draws a border around a running capture that Meowcal cannot hide.
    pub capture_border: bool,
    /// Set when this run started from a backup or from defaults.
    pub settings_recovery: Option<crate::config_store::notice::RecoveryNotice>,
}

/// Tauri does not expose WM_DISPLAYCHANGE. Detect idle hotplug as well as
/// changes during translation, without adding a frontend polling loop.
pub fn watch_topology(app: AppHandle, state: &AppState) {
    let task = tauri::async_runtime::spawn(async move {
        let mut previous = None;
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            let checking_app = app.clone();
            let current = tauri::async_runtime::spawn_blocking(move || {
                display_monitor::available(&checking_app)
            })
            .await
            .ok()
            .and_then(Result::ok);
            if current != previous {
                let _ = app.emit("display-context-changed", ());
                previous = current;
            }
        }
    });
    *lock_or_recover(&state.topology_watch) = Some(task);
}

pub fn stop_topology_watch(state: &AppState) {
    if let Some(task) = lock_or_recover(&state.topology_watch).take() {
        task.abort();
    }
}

pub async fn context(app: &AppHandle, state: &AppState) -> Result<DisplayContext, String> {
    let monitors = display_monitor::available(app)?;
    let current = display_monitor::current(app)?;
    let running = state.settled_running().await;
    let region = lock_or_recover(&state.capture).visible_region(&current, running, &monitors);
    let last_areas = saved_areas(state)
        .is_some_and(|saved| saved.monitor == current && saved.monitor.is_present(&monitors));
    Ok(DisplayContext {
        multiple_displays: monitors.len() > 1,
        region,
        last_areas,
        capture_border: crate::capture::border_shown(),
        settings_recovery: crate::config_store::notice::current(),
    })
}

fn saved_areas(state: &AppState) -> Option<crate::saved_areas::SavedAreas> {
    let selected = state.current_capture_selection();
    crate::saved_areas::SavedAreas::available(&lock_or_recover(&state.config), selected)
}

pub async fn region_for_action(
    app: &AppHandle,
    state: &AppState,
    from_selector: bool,
) -> Result<Option<CaptureRegion>, String> {
    let monitors = display_monitor::available(app)?;
    if from_selector {
        return Ok(lock_or_recover(&state.capture).region_for_pending_selector(&monitors));
    }
    let current = display_monitor::current(app)?;
    let running = state.settled_running().await;
    Ok(lock_or_recover(&state.capture).visible_region(&current, running, &monitors))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutTarget {
    monitor: CaptureMonitor,
    has_saved_area: bool,
}

#[tauri::command]
pub async fn get_translation_shortcut_target(
    app: AppHandle,
    state: State<'_, AppState>,
    window: WebviewWindow,
) -> Result<ShortcutTarget, String> {
    if window.label() != "main" {
        return Err("SHORTCUT_UNAVAILABLE".into());
    }
    state.startup_gate.wait_until_ready().await?;
    let monitor = display_monitor::under_cursor(&app)?;
    let has_saved_area = saved_areas(&state).is_some_and(|saved| saved.monitor == monitor);
    Ok(ShortcutTarget {
        monitor,
        has_saved_area,
    })
}

/// Bind the next session to its monitor and give it its first subtitle areas.
/// Returns the whole-monitor selection the session reads.
pub fn for_start(
    app: &AppHandle,
    state: &AppState,
    shortcut_monitor: Option<CaptureMonitor>,
    areas: Option<StartAreas>,
) -> Result<CaptureSelection, String> {
    let monitor = match shortcut_monitor {
        Some(monitor) => monitor,
        None => display_monitor::current(app)?,
    };
    let monitors = display_monitor::available(app)?;
    let find_subtitles = lock_or_recover(&state.config).find_subtitles;
    let saved = saved_areas(state);
    // A start that does not say, such as the shortcut, follows the setting.
    let areas = areas.unwrap_or(if find_subtitles {
        StartAreas::Find
    } else {
        StartAreas::Drawn
    });
    let plan = plan_start(
        areas,
        &monitor,
        &monitors,
        state.current_capture_selection(),
        saved,
        find_subtitles,
    )
    .map_err(|e| e.to_string())?;
    state.begin_areas(
        plan.anchor.clone(),
        &plan.restored,
        &plan.pins,
        plan.auto_find,
    );
    Ok(plan.anchor)
}

#[derive(Debug, PartialEq)]
pub(crate) struct StartPlan {
    pub anchor: CaptureSelection,
    pub restored: Vec<(CaptureRegion, u32)>,
    pub pins: Vec<crate::capture_areas::PlatePin>,
    pub auto_find: bool,
}

/// `Find` looks for subtitles whatever the setting says: the user asked for it
/// and the session has no other area. The other two keep looking only when the
/// setting is on.
pub(crate) fn plan_start(
    areas: StartAreas,
    monitor: &CaptureMonitor,
    monitors: &[CaptureMonitor],
    selected: Option<CaptureSelection>,
    saved: Option<crate::saved_areas::SavedAreas>,
    find_subtitles: bool,
) -> Result<StartPlan, TargetError> {
    let (bound, restored, pins, auto_find) = match areas {
        StartAreas::Find => (monitor.clone(), Vec::new(), Vec::new(), true),
        StartAreas::Last => {
            let saved = saved.ok_or(TargetError::SelectOnCurrentDisplay)?;
            if !saved.monitor.is_present(monitors) {
                return Err(TargetError::DisplayChanged);
            }
            if &saved.monitor != monitor {
                return Err(TargetError::SelectOnCurrentDisplay);
            }
            let restored = saved.restored();
            (saved.monitor, restored, saved.pins, find_subtitles)
        }
        StartAreas::Drawn => {
            let selected = selected.ok_or(TargetError::SelectOnCurrentDisplay)?;
            selected.validate_start(monitor, monitors)?;
            (
                selected.monitor,
                vec![(selected.region, 1)],
                Vec::new(),
                find_subtitles,
            )
        }
    };
    let anchor = CaptureSelection::whole(bound)?;
    anchor.validate_start(monitor, monitors)?;
    Ok(StartPlan {
        anchor,
        restored,
        pins,
        auto_find,
    })
}

pub fn invalidate(app: &AppHandle, state: &AppState, session_id: u64) -> bool {
    if !state.lose_capture_display(session_id) {
        return false;
    }
    tracing::warn!(session_id, "Capture display changed; stopping translation");
    let _ = crate::overlay::hide_overlay(app);
    let _ = app.emit(
        "display-invalidated",
        TargetError::DisplayChanged.to_string(),
    );
    true
}

pub async fn set_region(
    app: &AppHandle,
    state: &AppState,
    region: CaptureRegion,
    scale: f64,
    selection_id: Option<u64>,
    window_label: &str,
) -> Result<(), String> {
    let _transition = state.session_lifecycle.control.lock().await;
    crate::app_state::validate_capture_region(region.width, region.height, scale)?;
    let monitors = display_monitor::available(app)
        .inspect_err(|_| tracing::warn!("Area selection failed: recheck displays"))?;
    let main_monitor = (window_label == "main" && !state.is_translation_running())
        .then(|| display_monitor::current(app))
        .transpose()?;
    let selection = {
        let capture = lock_or_recover(&state.capture);
        if window_label == "selector" && !state.is_translation_running() {
            capture
                .selection_to_confirm(
                    selection_id.ok_or_else(|| TargetError::ExpiredSelection.to_string())?,
                    region,
                    &monitors,
                )
                .inspect_err(|cause| {
                    tracing::warn!(?cause, "Area selection failed: recheck selection")
                })
                .map_err(|e| e.to_string())?
        } else if let Some(monitor) = main_monitor {
            if (monitor.scale_factor - scale).abs() > 0.001 {
                return Err(TargetError::DisplayChanged.to_string());
            }
            CaptureSelection::new(region, monitor).map_err(|e| e.to_string())?
        } else if matches!(window_label, "overlay" | "main") && state.is_translation_running() {
            let selected = capture
                .selected
                .as_ref()
                .ok_or_else(|| TargetError::DisplayChanged.to_string())?;
            if !selected.monitor.is_present(&monitors)
                || (selected.monitor.scale_factor - scale).abs() > 0.001
            {
                return Err(TargetError::DisplayChanged.to_string());
            }
            CaptureSelection::new(region, selected.monitor.clone()).map_err(|e| e.to_string())?
        } else {
            return Err(TargetError::ExpiredSelection.to_string());
        }
    };
    keep(app, &selection).await
}

/// Use the area now, and in later runs once it is on disk.
async fn keep(app: &AppHandle, selection: &CaptureSelection) -> Result<(), String> {
    let app = app.clone();
    let selection = selection.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (_, written) = crate::config_save::apply_live(
            &state.config,
            |config| {
                config.last_capture_region = Some(selection.region);
                config.last_capture_scale_factor = Some(selection.monitor.scale_factor);
                config.last_capture_monitor = Some(selection.monitor.clone());
            },
            |config| {
                state.set_capture_selection(selection.clone());
                crate::config::save_config(&app, config)
            },
        );
        if let Err(error) = written {
            tracing::warn!(%error, "The selected area is in use but was not saved");
        }
    })
    .await
    .map_err(|e| e.to_string())
}

/// Independent from OCR/inference awaits, so a lost display cannot leave a
/// translation running against stale pixels until the model returns.
pub fn watch(
    app: AppHandle,
    selection: CaptureSelection,
    session_id: u64,
    mut stopped: watch::Receiver<bool>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = tokio::time::sleep(std::time::Duration::from_millis(250)) => {},
                _ = stopped.changed() => break,
            }
            let state = app.state::<AppState>();
            if !state.pipeline_clock.is_session_current(session_id)
                || !state.is_translation_running()
            {
                break;
            }
            let checking_app = app.clone();
            let monitor = selection.monitor.clone();
            let valid = tauri::async_runtime::spawn_blocking(move || {
                display_monitor::require_present(&checking_app, &monitor)?;
                display_monitor::require_overlay(&checking_app, &monitor)
            })
            .await
            .is_ok_and(|result| result.is_ok());
            if valid {
                continue;
            }
            let state = app.state::<AppState>();
            let _transition = state.session_lifecycle.control.lock().await;
            if !invalidate(&app, &state, session_id) {
                break;
            }
            if let Err(error) = state.session_lifecycle.wait_stopped().await {
                tracing::warn!(%error, "Display change capture cleanup failed");
            }
            break;
        }
    })
}

#[cfg(test)]
#[path = "display_session_tests.rs"]
mod tests;
