//! One subtitle area's path from recognised text to its plate.
//!
//! Every area keeps its own band history, cue queue and notices, so a quiet
//! area cannot clear another area's line and a busy one cannot starve it. The
//! areas share the capture, the recogniser and the translation engine.

use crate::app_state::AppState;
use crate::capture_area_commands::{suggest, AreaSuggestion};
use crate::capture_areas::{Area, AreaId, AreaOrigin, AreasSnapshot};
use crate::capture_target::CaptureSelection;
use crate::config::CaptureRegion;
use crate::llm::TranslationManager;
use crate::ocr::{BandFilter, OcrResult};
use crate::pipeline_notices::Notices;
use crate::pipeline_session::PipelineToken;
use crate::pipeline_translation::{Frame, TranslationWorkers, Translator, TranslatorSession};
use crate::sync_utils::lock_or_recover;
use crate::translation_eligibility::Eligibility;
use std::time::{Duration, Instant, SystemTime};
use tauri::{AppHandle, Manager};
use tokio::sync::watch;
use tracing::{debug, info, warn};

/// A found area that never showed a subtitle was a wrong guess.
const WRONG_GUESS_AFTER: Duration = Duration::from_secs(12);
/// A found area whose subtitles stopped this long ago is removed. Meowcal
/// finds it again when they come back.
const FOUND_QUIET_AFTER: Duration = Duration::from_secs(120);
/// A drawn area this long without subtitles is worth asking the user about.
const DRAWN_QUIET_AFTER: Duration = Duration::from_secs(90);

/// The settings every area of a session reads with.
pub(crate) struct Reading {
    pub eligibility: Eligibility,
    pub min_chars: usize,
    pub interval_ms: u64,
    pub mode: crate::ocr::RecognitionMode,
}

/// The capture one tick's lines came from.
pub(crate) struct Tick {
    pub token: PipelineToken,
    pub region_generation: u64,
    pub started: Instant,
    pub captured_at: SystemTime,
    pub capture_ms: u64,
    pub ocr_ms: u64,
    pub sample_ms: u64,
}

/// What the capture loop should do about an area that has gone quiet.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Quiet {
    No,
    /// Remove a found area. `wrong_guess` also keeps Meowcal from finding the
    /// same spot again in this session.
    Retire {
        wrong_guess: bool,
    },
    /// Ask the user whether a drawn area is still needed.
    Ask,
}

pub(crate) struct Lane {
    pub id: AreaId,
    pub region: CaptureRegion,
    pub physical: CaptureRegion,
    origin: AreaOrigin,
    /// The source language's writing system, when the catalog knows it.
    script: Option<String>,
    band_filter: BandFilter,
    readings: crate::ocr::CaptureOcr,
    translator: Translator,
    workers: Option<TranslationWorkers>,
    notices: Notices,
    since: Instant,
    spoke_at: Option<Instant>,
    asked: bool,
}

impl Lane {
    pub(crate) fn open(
        area: &Area,
        physical: CaptureRegion,
        session: &TranslatorSession,
        reading: &Reading,
        stop: watch::Receiver<bool>,
        now: Instant,
    ) -> Self {
        let translator = Translator::new(session, area.id);
        let workers = translator.start(stop);
        Self {
            id: area.id,
            region: area.region,
            physical,
            origin: area.origin,
            script: crate::language_catalog::cached_language(&session.source_language)
                .map(|language| language.script.clone()),
            band_filter: BandFilter::new(reading.interval_ms),
            readings: crate::ocr::CaptureOcr::with_mode(reading.mode),
            translator,
            workers: Some(workers),
            notices: Notices::new(),
            since: now,
            spoke_at: None,
            asked: false,
        }
    }

    /// Follow an edit to the area. A moved area reads different pixels, so
    /// nothing it remembered still applies.
    pub(crate) fn follow(
        &mut self,
        area: &Area,
        physical: CaptureRegion,
        reading: &Reading,
        manager: &TranslationManager,
        now: Instant,
    ) {
        self.origin = area.origin;
        if self.region == area.region {
            return;
        }
        debug!(
            area = self.id,
            "Subtitle area changed, clearing recent lines"
        );
        self.region = area.region;
        self.physical = physical;
        self.band_filter = BandFilter::new(reading.interval_ms);
        self.readings.reset();
        self.notices = Notices::new();
        self.translator.reset();
        manager.forget_recent_lines();
        self.since = now;
        self.spoke_at = None;
        self.asked = false;
    }

    /// This area's recent readings, for the session's reader.
    pub(crate) fn readings(&mut self) -> &mut crate::ocr::CaptureOcr {
        &mut self.readings
    }

    /// A capture that failed says nothing about what the area shows now.
    pub(crate) fn forget_readings(&mut self) {
        self.readings.reset();
    }

    pub(crate) async fn close(mut self) {
        if let Some(workers) = self.workers.take() {
            workers.stop().await;
        }
    }

    /// Take one recognised frame of this area. Returns whether the frame held
    /// text that may be translated, and whether that text was a new line for
    /// the session's name table.
    pub(crate) fn observe(
        &mut self,
        result: OcrResult,
        tick: &Tick,
        reading: &Reading,
        manager: &TranslationManager,
    ) -> Observed {
        let token = tick.token;
        let observed_text = result.text.trim().to_string();
        let result = self.band_filter.apply_captured(
            result,
            reading.eligibility,
            tick.started,
            tick.captured_at,
        );
        let text = if result.is_empty() {
            observed_text.clone()
        } else {
            result.text.trim().to_string()
        };
        let rejection = crate::ocr_gate::classify(&text, reading.min_chars, reading.eligibility);
        // An empty picture sometimes reads as a stray character of another
        // script. In an area Meowcal chose itself, that is not a subtitle.
        let stray = self.origin == AreaOrigin::Found
            && self
                .script
                .as_deref()
                .is_some_and(|script| !crate::ocr::scout::written_in(script, &text));
        let readable = !result.is_empty() && rejection.is_none() && !stray;
        let admitted = self.translator.observe(
            Frame {
                token,
                region_generation: tick.region_generation,
                text: text.clone(),
                context_prompt: manager.get_context_prompt(&text),
                started: tick.started,
                capture_ms: tick.capture_ms,
                ocr_ms: tick.ocr_ms,
                sample_ms: tick.sample_ms,
            },
            readable,
        );
        let mut observed = Observed {
            saw_text: !observed_text.is_empty(),
            new_line: None,
            confirming: rejection.is_none() && self.band_filter.needs_confirmation(),
            quiet: None,
        };
        if result.is_empty() {
            debug!(
                session_id = token.session_id,
                capture_id = token.capture_id,
                area = self.id,
                reason = self.band_filter.skip_reason(),
                "Subtitle band skipped"
            );
            let held = self.band_filter.held_lines();
            let (busy, left) = self.translator.quiet_status(tick.started);
            observed.quiet = left;
            if let Some(quiet) =
                self.notices
                    .quiet_region(token.session_id, token.capture_id, held, busy)
            {
                self.translator.emit_if_idle(quiet);
            }
            return observed;
        }
        if stray {
            return observed;
        }
        self.notices.saw_text();
        if let Some(rejection) = rejection {
            crate::pipeline_ocr::log_rejection(token, rejection, &text, reading.min_chars);
            let busy = self.translator.is_busy();
            if let Some(notice) =
                self.notices
                    .unreadable_source(token.session_id, token.capture_id, rejection, busy)
            {
                self.translator.emit_if_idle(notice);
            }
            return observed;
        }
        if manager.record_ocr_line(&text) {
            observed.new_line = Some(text.clone());
        }
        if admitted {
            // A new line, not the same text read again: the area is alive.
            self.spoke_at = Some(tick.started);
            self.notices.translated();
            info!(
                area = self.id,
                "📝 OCR detected ({} chars)",
                text.chars().count()
            );
        }
        observed
    }

    /// Whether this area has been without subtitles long enough to act on.
    /// `kept` is true when the user gave the area's plate a place or merged
    /// it; such an area is not removed behind their back.
    pub(crate) fn quiet(&mut self, now: Instant, kept: bool) -> Quiet {
        let silent = now.saturating_duration_since(self.spoke_at.unwrap_or(self.since));
        let verdict = quiet_verdict(self.origin, self.spoke_at.is_some(), silent, kept);
        if verdict == Quiet::Ask && std::mem::replace(&mut self.asked, true) {
            return Quiet::No;
        }
        verdict
    }
}

/// What a silence of `silent` means for an area; a drawn area is asked about
/// once, which the caller tracks.
fn quiet_verdict(origin: AreaOrigin, spoke: bool, silent: Duration, kept: bool) -> Quiet {
    match origin {
        AreaOrigin::Found if kept => Quiet::No,
        AreaOrigin::Found if !spoke && silent >= WRONG_GUESS_AFTER => {
            Quiet::Retire { wrong_guess: true }
        }
        AreaOrigin::Found if silent >= FOUND_QUIET_AFTER => Quiet::Retire { wrong_guess: false },
        AreaOrigin::Drawn if silent >= DRAWN_QUIET_AFTER => Quiet::Ask,
        _ => Quiet::No,
    }
}

pub(crate) struct Observed {
    pub saw_text: bool,
    pub new_line: Option<String>,
    /// New text was seen once and waits for a second reading.
    pub confirming: bool,
    /// How long until the line this area shows is cleared, while it is blank.
    pub quiet: Option<Duration>,
}

/// Open a lane for each new area, update the ones that changed and close the
/// ones that are gone.
pub(crate) async fn follow_areas(
    lanes: Vec<Lane>,
    snapshot: &AreasSnapshot,
    selection: &CaptureSelection,
    translators: &TranslatorSession,
    reading: &Reading,
    stop: &watch::Receiver<bool>,
    now: Instant,
) -> Vec<Lane> {
    let mut open: Vec<Option<Lane>> = lanes.into_iter().map(Some).collect();
    let mut next = Vec::with_capacity(snapshot.areas.len());
    for area in &snapshot.areas {
        let Ok(physical) = CaptureSelection::new(area.region, selection.monitor.clone())
            .and_then(|area| area.physical_local())
        else {
            warn!(area = area.id, "Subtitle area is outside the display");
            continue;
        };
        let existing = open
            .iter_mut()
            .find(|lane| lane.as_ref().is_some_and(|lane| lane.id == area.id))
            .and_then(Option::take);
        next.push(match existing {
            Some(mut lane) => {
                lane.follow(area, physical, reading, &translators.manager, now);
                lane
            }
            None => Lane::open(area, physical, translators, reading, stop.clone(), now),
        });
    }
    for lane in open.into_iter().flatten() {
        lane.close().await;
    }
    next
}

/// Remove the found areas whose subtitles are gone, and ask about a drawn
/// area that has shown none for a long time.
pub(crate) fn retire_quiet(app: &AppHandle, lanes: &mut [Lane], now: Instant) {
    let state = app.state::<AppState>();
    for lane in lanes {
        let kept = lock_or_recover(&state.areas).is_kept(lane.id);
        match lane.quiet(now, kept) {
            Quiet::No => {}
            Quiet::Retire { wrong_guess } => {
                info!(area = lane.id, wrong_guess, "Found subtitle area retired");
                lock_or_recover(&state.areas).retire_found(lane.id, wrong_guess, now);
            }
            Quiet::Ask => suggest(app, AreaSuggestion::QuietArea { id: lane.id }),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_found_area_the_user_placed_or_merged_is_never_removed() {
        let long = FOUND_QUIET_AFTER * 2;
        assert_eq!(
            quiet_verdict(AreaOrigin::Found, false, long, true),
            Quiet::No
        );
        assert_eq!(
            quiet_verdict(AreaOrigin::Found, true, long, true),
            Quiet::No
        );
    }

    #[test]
    fn an_untouched_found_area_goes_when_it_never_spoke_or_fell_silent() {
        assert_eq!(
            quiet_verdict(AreaOrigin::Found, false, WRONG_GUESS_AFTER, false),
            Quiet::Retire { wrong_guess: true }
        );
        assert_eq!(
            quiet_verdict(AreaOrigin::Found, true, WRONG_GUESS_AFTER, false),
            Quiet::No
        );
        assert_eq!(
            quiet_verdict(AreaOrigin::Found, true, FOUND_QUIET_AFTER, false),
            Quiet::Retire { wrong_guess: false }
        );
        assert_eq!(
            quiet_verdict(AreaOrigin::Drawn, false, DRAWN_QUIET_AFTER, false),
            Quiet::Ask
        );
    }
}
