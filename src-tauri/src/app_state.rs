//! Shared application state that persists across Tauri commands.

use std::sync::{Arc, Mutex};

use tokio::sync::watch;

use crate::capture_target::{CaptureSelection, CaptureState};
use crate::config::{AppConfig, CaptureRegion};
use crate::llm::TranslationDiagnosticsState;
use crate::pipeline_session::PipelineClock;
use crate::selector_window::SnapshotSlot;
use crate::startup_gate::StartupGate;
use crate::sync_utils::lock_or_recover;

/// The application state, managed by Tauri
pub struct AppState {
    pub startup_gate: StartupGate,
    /// Current app configuration (settings)
    pub config: Mutex<AppConfig>,
    /// Keep settings persistence and native publication in the same order across webviews.
    pub settings_save: tokio::sync::Mutex<()>,
    pub(crate) recovery: crate::engine_recovery::home::Recovery,
    /// A checked model from an incomplete folder, for an explicit Setup retry only.
    pub setup_model_source: Mutex<Option<std::path::PathBuf>>,
    /// Whether translation is currently active
    pub is_running: Mutex<bool>,
    pub session_lifecycle: crate::session_lifecycle::SessionLifecycle,
    pub topology_watch: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    /// Region, monitor identity, DPI and pending selector share one lock.
    pub capture: Mutex<CaptureState>,
    /// The subtitle areas of the preparing or running session.
    pub areas: Mutex<crate::capture_areas::AreaSet>,
    /// Where Meowcal's own island and plates are drawn, so a scan of the
    /// screen does not find them as subtitles.
    pub overlay_surfaces: Mutex<Vec<CaptureRegion>>,
    pub area_selection: crate::area_selection::SelectionRequests,
    /// Stop signal sender for the translation loop
    /// When we send `true` through this, the loop stops
    pub stop_signal: Mutex<Option<watch::Sender<bool>>>,
    /// Diagnostics for translation backends
    pub translation_diagnostics: Arc<Mutex<TranslationDiagnosticsState>>,
    /// Monotonic session/capture identities used to suppress stale async results.
    pub pipeline_clock: Arc<PipelineClock>,

    /// Overlay renderer liveness: ready/heartbeat timestamps and recovery
    /// state, owned by `overlay::liveness`.
    pub overlay_liveness: Mutex<crate::overlay::liveness::LivenessState>,

    /// Latest "desktop snapshot" for the area selector window.
    ///
    /// Why we need this:
    /// - On some Windows/WebView2 versions, transparent webviews regress to opaque grey/black.
    /// - The selector window is supposed to be fullscreen transparent so the user can see the desktop.
    /// - As a fallback, we capture a screenshot *before* showing the selector and render it as an image.
    pub selector_snapshot: SnapshotSlot,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            startup_gate: StartupGate::default(),
            config: Mutex::new(AppConfig::default()),
            settings_save: tokio::sync::Mutex::new(()),
            recovery: Default::default(),
            setup_model_source: Mutex::new(None),
            is_running: Mutex::new(false),
            session_lifecycle: crate::session_lifecycle::SessionLifecycle::default(),
            topology_watch: Mutex::new(None),
            capture: Mutex::new(CaptureState::default()),
            areas: Mutex::new(crate::capture_areas::AreaSet::default()),
            overlay_surfaces: Mutex::new(Vec::new()),
            area_selection: crate::area_selection::SelectionRequests::default(),
            stop_signal: Mutex::new(None),
            translation_diagnostics: Arc::new(Mutex::new(TranslationDiagnosticsState::default())),
            pipeline_clock: Arc::new(PipelineClock::default()),
            overlay_liveness: Mutex::new(crate::overlay::liveness::LivenessState::default()),
            selector_snapshot: Mutex::new(None),
        }
    }
}

impl AppState {
    /// The settings loaded from disk. The WebView can call commands before
    /// Tauri setup has read them, and the in-memory defaults would report an
    /// installed engine as missing.
    pub async fn loaded_config(&self) -> Result<AppConfig, String> {
        self.startup_gate.wait_until_ready().await?;
        Ok(lock_or_recover(&self.config).clone())
    }

    pub fn set_capture_selection(&self, selection: CaptureSelection) {
        let mut capture = lock_or_recover(&self.capture);
        capture.selected = Some(selection);
        self.pipeline_clock.invalidate_capture();
    }

    /// The area the user selected on Home, whether or not a session runs.
    pub fn current_capture_selection(&self) -> Option<CaptureSelection> {
        lock_or_recover(&self.capture).selected.clone()
    }

    /// The monitor the preparing or running session reads.
    pub fn session_anchor(&self) -> Option<CaptureSelection> {
        lock_or_recover(&self.capture).anchor.clone()
    }

    /// Bind the next session to a monitor and give it its first areas. Caller
    /// holds the session transition lock.
    pub fn begin_areas(
        &self,
        anchor: CaptureSelection,
        restored: &[(CaptureRegion, u32)],
        pins: &[crate::capture_areas::PlatePin],
        auto_find: bool,
    ) {
        lock_or_recover(&self.capture).anchor = Some(anchor);
        let limit = lock_or_recover(&self.config).auto_area_limit;
        lock_or_recover(&self.areas).begin(restored, pins, auto_find, limit);
        lock_or_recover(&self.overlay_surfaces).clear();
    }

    /// Caller holds the session transition lock. A delayed display probe must
    /// never invalidate a replacement session.
    pub fn lose_capture_display(&self, session_id: u64) -> bool {
        if !self.pipeline_clock.is_session_current(session_id) {
            return false;
        }
        self.pipeline_clock.invalidate_session();
        let mut capture = lock_or_recover(&self.capture);
        capture.selected = None;
        capture.anchor = None;
        capture.cancel_selection();
        if let Some(stop) = lock_or_recover(&self.stop_signal).as_ref() {
            let _ = stop.send(true);
        }
        true
    }

    /// Caller holds lifecycle.control until cleanup and any replacement launch finish.
    pub(crate) async fn stop_capture(&self) -> Result<u64, String> {
        let stopped = self.pipeline_clock.invalidate_session();
        if let Some(sender) = lock_or_recover(&self.stop_signal).take() {
            let _ = sender.send(true);
        }
        self.session_lifecycle.wait_stopped().await?;
        Ok(stopped)
    }

    /// Whether a session runs, once one that lost its display has ended. Home shows
    /// that session as stopped while its loop is still cleaning up, so a new
    /// selection or start waits for it. Caller holds the session transition lock.
    pub(crate) async fn running_unless_lost(&self) -> Result<bool, String> {
        let ending = lock_or_recover(&self.stop_signal)
            .as_ref()
            .is_some_and(|stop| *stop.borrow());
        if ending {
            self.session_lifecycle.wait_stopped().await?;
        }
        Ok(self.is_translation_running())
    }

    /// Query from outside a transition, after the old task or its replacement settles.
    pub(crate) async fn settled_running(&self) -> bool {
        let _control = self.session_lifecycle.control.lock().await;
        self.is_translation_running()
    }

    /// Whether the translation loop is running.
    pub fn is_translation_running(&self) -> bool {
        *lock_or_recover(&self.is_running)
    }
}

/// Reject a region that cannot be captured before it reaches the state.
///
/// A zero or negative extent produces no pixels, and a non-positive scale
/// factor maps every logical coordinate onto the same physical one.
pub fn validate_capture_region(width: i32, height: i32, scale_factor: f64) -> Result<(), String> {
    if width <= 0 || height <= 0 {
        return Err("Width and height must be positive".to_string());
    }
    if !scale_factor.is_finite() || scale_factor <= 0.0 {
        return Err("Scale factor must be positive".to_string());
    }
    Ok(())
}

#[cfg(test)]
#[path = "app_state_tests.rs"]
mod tests;
