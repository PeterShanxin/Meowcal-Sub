use super::preparation::Preparation;
use crate::{app_state::AppState, capture_target::CaptureMonitor, display_monitor};
use tauri::{AppHandle, State, WebviewWindow};

fn owns_notice(state: &AppState, pending: &Preparation, id: u64) -> bool {
    matches!(pending, Preparation::Running(session) if session.session_id == id)
        && state.session_anchor().is_none()
        && !state.pipeline_clock.is_session_current(id)
}

async fn hide(window: WebviewWindow) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        window.hide().map_err(|e| e.to_string())?;
        // Hide queues a window message. Read visibility back on the same queue,
        // then wait for the desktop to repaint before the selector takes its snapshot.
        if window.is_visible().map_err(|e| e.to_string())? {
            return Err("Display notice is still visible".to_owned());
        }
        #[cfg(windows)]
        // SAFETY: DwmFlush takes no arguments and retains no caller resources.
        unsafe { windows::Win32::Graphics::Dwm::DwmFlush() }.map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The user selects an area before answering the notice, or before it shows.
/// Take it away for good: a late retry then no longer owns it. Caller holds the
/// session transition lock.
pub(crate) async fn retire(app: &AppHandle, state: &AppState, pending: &mut Preparation) {
    let Preparation::Running(session) = &*pending else {
        return;
    };
    if !owns_notice(state, pending, session.session_id) {
        return;
    }
    if let Some(window) = super::get_overlay_window(app) {
        if let Err(error) = hide(window).await {
            tracing::warn!(%error, "Could not hide the display notice before a selection");
        }
    }
    pending.clear();
}

/// A display loss clears the anchor but leaves the last session in the slot.
/// Serialize both show and dismissal with Start and Exit, including late retries.
#[tauri::command]
pub async fn set_display_notice(
    app: AppHandle,
    state: State<'_, AppState>,
    session_id: u64,
    visible: bool,
) -> Result<Option<CaptureMonitor>, String> {
    let mut pending = state.session_lifecycle.control.lock().await;
    if !owns_notice(&state, &pending, session_id) {
        return Err("SESSION_CHANGED".into());
    }
    let window = super::get_overlay_window(&app).ok_or("Overlay window not found")?;
    if !visible {
        hide(window).await?;
        pending.clear();
        return Ok(None);
    }
    // Windows may briefly report no monitors during a mode change.
    let Some(monitor) = display_monitor::under_cursor(&app)
        .ok()
        .or_else(|| display_monitor::available(&app).ok()?.into_iter().next())
    else {
        return Ok(None);
    };
    window
        .set_ignore_cursor_events(true)
        .map_err(|e| e.to_string())?;
    if let Err(error) = super::show_on_monitor(&app, &window, &monitor)
        .and_then(|()| display_monitor::require_overlay(&app, &monitor))
    {
        window.hide().map_err(|e| e.to_string())?;
        tracing::debug!(%error, "Display notice placement failed");
        return Ok(None);
    }
    Ok(Some(monitor))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{active_session::ActiveSession, config::AppConfig, ocr::ReaderStatus};

    #[test]
    fn only_the_lost_session_can_show_or_hide_the_notice() {
        let state = AppState::default();
        let id = state.pipeline_clock.begin_session();
        let pending = Preparation::Running(ActiveSession::new(
            id,
            None,
            AppConfig::default(),
            ReaderStatus::fixture(),
        ));
        assert!(!owns_notice(&state, &pending, id));
        assert!(state.lose_capture_display(id));
        assert!(owns_notice(&state, &pending, id));
        assert!(pending
            .replay(&state, crate::core_client::RecoveryStatus::Ready)
            .is_none());
        assert!(!owns_notice(&state, &Preparation::Idle, id));
        assert!(!owns_notice(
            &state,
            &Preparation::Opening("new".into()),
            id
        ));
        assert!(!owns_notice(&state, &pending, id + 1));
    }
}
