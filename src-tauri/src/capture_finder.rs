//! The session's looks at the whole screen.
//!
//! One frame serves up to three questions: where subtitles are (`Scan`),
//! whether the film plays (`Motion`), and whether the subtitles have left the
//! user's only area (`Seek`). This module decides which ones a tick asks and
//! hands the answers on.

use crate::app_state::AppState;
use crate::capture::CaptureResult;
use crate::capture_area_commands::{suggest, withdraw};
use crate::capture_areas::{AreaSet, AreasSnapshot};
use crate::capture_lane::{found_any, lost, watch, Lane};
use crate::capture_motion::Motion;
use crate::capture_scan::{holds, logical_size, Scan, Shown};
use crate::capture_seek::Seek;
use crate::capture_target::CaptureMonitor;
use crate::ocr::scout::Candidate;
use crate::sync_utils::lock_or_recover;
use std::time::Instant;
use tauri::{AppHandle, Manager};

pub(crate) struct Finder {
    pub scan: Scan,
    pub motion: Motion,
    seek: Seek,
    monitor: CaptureMonitor,
}

/// What a tick does beyond reading the areas.
pub(crate) struct Looks {
    /// Take a frame of the whole screen, not only of the areas.
    pub whole: bool,
    /// Read that frame for subtitles.
    pub scan: bool,
}

impl Finder {
    pub(crate) fn new(monitor: &CaptureMonitor, source_language: &str, now: Instant) -> Self {
        Self {
            scan: Scan::new(monitor, source_language, now),
            motion: Motion::default(),
            seek: Seek::default(),
            monitor: monitor.clone(),
        }
    }

    /// Act on what a finished scan found: add areas, or offer the user the
    /// place their area lost. A failed read is handed back for the session's
    /// reader to recover from.
    pub(crate) fn collect(
        &mut self,
        app: &AppHandle,
        shown: &Shown,
    ) -> Option<crate::ocr::OcrError> {
        let candidates = match self.scan.collect(app, shown) {
            Ok(candidates) => candidates,
            Err(error) => return Some(error),
        };
        let now = Instant::now();
        let state = app.state::<AppState>();
        let mut areas = lock_or_recover(&state.areas);
        if areas.auto_find() {
            add_found(&mut areas, &candidates, now);
            return None;
        }
        let offer = self.seek.consider(&candidates, &areas, now);
        drop(areas);
        if let Some(offer) = offer {
            tracing::info!(?offer, "Subtitles found outside the user's area");
            suggest(app, offer);
        }
        None
    }

    /// What this tick should look at the whole screen for.
    pub(crate) fn plan(
        &mut self,
        app: &AppHandle,
        lanes: &[Lane],
        areas: &AreasSnapshot,
        now: Instant,
    ) -> Looks {
        let wanted = lock_or_recover(&app.state::<AppState>().config).suggest_new_place;
        let lost = lost(lanes, areas.auto_find, now).filter(|_| wanted);
        if !wanted && self.seek.asked() {
            withdraw(app);
        }
        self.seek.follow(lost, &self.motion, now);
        let seeking = self.seek.watch(now);
        let pace = seeking.unwrap_or_else(|| watch(lanes, areas.full, now));
        let motion = self.seek.wants_motion() || found_any(lanes);
        let scan = self
            .scan
            .due(now, pace, areas.auto_find || seeking.is_some());
        Looks {
            whole: scan || (motion && self.motion.overdue(now)),
            scan,
        }
    }

    /// Compare a frame of the whole monitor, when there is one, with the last.
    /// The areas are left out, since subtitles change over a still picture,
    /// and so is everything Meowcal draws.
    pub(crate) fn look(
        &mut self,
        app: &AppHandle,
        frame: Option<&CaptureResult>,
        lanes: &[Lane],
        now: Instant,
    ) {
        let Some(frame) = frame.filter(|_| self.motion.due(now)) else {
            return;
        };
        let (width, height) = logical_size(&self.monitor);
        let own = lock_or_recover(&app.state::<AppState>().overlay_surfaces).clone();
        let windows = crate::capture_shown::OwnWindows::on(app, &self.monitor);
        let ignored = |x: f32, y: f32| {
            let (x, y) = (x * width as f32, y * height as f32);
            own.iter()
                .chain(lanes.iter().map(|lane| &lane.region))
                .any(|place| holds(place, x, y))
                // Behind the film a window hides nothing.
                || (windows.covers(x, y) && windows.shows(x, y))
        };
        self.motion
            .look(&frame.data, (frame.width, frame.height), ignored, now);
    }
}

/// Add the places a scan found to the session's areas.
fn add_found(areas: &mut AreaSet, candidates: &[Candidate], now: Instant) {
    for candidate in candidates {
        let region = candidate.region;
        match areas.offer_found(region, &candidate.text, candidate.lively, now) {
            Some(id) => tracing::info!(
                area = id,
                lively = candidate.lively,
                ?region,
                "Subtitle area found"
            ),
            None => drop(areas.fit_found(region, candidate.settled)),
        }
    }
}
