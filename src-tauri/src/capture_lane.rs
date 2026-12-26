//! One subtitle area's path from recognised text to its plate.
//!
//! Every area keeps its own band history, cue queue and notices, so a quiet
//! area cannot clear another area's line and a busy one cannot starve it. The
//! areas share the capture, the recogniser and the translation engine.

use crate::capture_areas::{Area, AreaId, AreaOrigin, AreasSnapshot};
use crate::capture_target::CaptureSelection;
use crate::config::{CaptureRegion, TranslationConfig};
use crate::llm::{prompt_source, TranslationManager};
use crate::ocr::{BandFilter, OcrResult};
use crate::page_text::PageText;
use crate::pipeline_notices::Notices;
use crate::pipeline_session::PipelineToken;
use crate::pipeline_translation::{Frame, TranslationWorkers, Translator, TranslatorSession};
use crate::translation_eligibility::Eligibility;
use std::time::{Duration, Instant, SystemTime};

mod axis;
mod settle;
pub(crate) use settle::{found_any, lost, settle, watch};
use tokio::sync::watch;
use tracing::{debug, info, warn};

/// The settings every area of a session reads with.
pub(crate) struct Reading {
    pub eligibility: Eligibility,
    pub min_chars: usize,
    pub interval_ms: u64,
    pub mode: crate::ocr::RecognitionMode,
    /// How much of a reading a translation prompt carries.
    prompt_chars: usize,
}

impl Reading {
    pub(crate) fn new(
        config: &TranslationConfig,
        interval_ms: u64,
        mode: crate::ocr::RecognitionMode,
    ) -> Self {
        Self {
            eligibility: config.eligibility(),
            min_chars: config.ocr.validation_strictness.min_significant_chars(),
            interval_ms,
            mode,
            prompt_chars: config.prompt_max_source_chars,
        }
    }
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

pub(crate) struct Lane {
    pub id: AreaId,
    pub region: CaptureRegion,
    pub physical: CaptureRegion,
    origin: AreaOrigin,
    /// The source language's writing system, when the catalog knows it.
    script: Option<String>,
    band_filter: BandFilter,
    readings: crate::ocr::CaptureOcr,
    page: PageText,
    translator: Translator,
    workers: Option<TranslationWorkers>,
    notices: Notices,
    since: Instant,
    spoke_at: Option<Instant>,
    /// When the area last read any text, new or not.
    seen_at: Option<Instant>,
    asked: bool,
    /// The lines read here lately, and how many of them were new; see `settle`.
    recent: crate::ocr::scout::Recent,
    lines: u32,
    /// The area has been blank since its last new line.
    cleared: bool,
    /// The line the area was found by, until the area reads another, and
    /// whether it has been handed on for translation.
    found_by: Option<String>,
    caught_up: u8,
}

impl Lane {
    pub(crate) fn open(
        area: &Area,
        physical: CaptureRegion,
        session: &TranslatorSession,
        reading: &Reading,
        stop: watch::Receiver<bool>,
        now: Instant,
        found_by: Option<String>,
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
            page: PageText::default(),
            translator,
            workers: Some(workers),
            notices: Notices::new(),
            since: now,
            spoke_at: None,
            seen_at: None,
            asked: false,
            recent: Default::default(),
            lines: 0,
            cleared: false,
            found_by,
            caught_up: 0,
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
        // An area the user moves becomes theirs, so one that is still found
        // was only refitted around the subtitle it already reads.
        let refitted = self.origin == AreaOrigin::Found && area.origin == AreaOrigin::Found;
        self.origin = area.origin;
        if self.region == area.region {
            return;
        }
        self.region = area.region;
        self.physical = physical;
        // Remembered bands are measured from the old corner.
        self.band_filter = BandFilter::new(reading.interval_ms);
        self.readings.reset();
        if refitted {
            // The line on its plate and what the area has read still stand.
            return;
        }
        debug!(
            area = self.id,
            "Subtitle area changed, clearing recent lines"
        );
        self.notices = Notices::new();
        self.page.clear();
        self.translator.reset();
        manager.forget_recent_lines();
        self.since = now;
        self.spoke_at = None;
        self.seen_at = None;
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
        let found = self.origin == AreaOrigin::Found;
        let result = if found { axis::on_axis(result) } else { result };
        let observed_text = result.text.trim().to_string();
        self.cleared |= observed_text.is_empty();
        if !observed_text.is_empty() {
            self.seen_at = Some(tick.started);
        }
        let result = self.band_filter.apply_captured(
            result,
            reading.eligibility,
            tick.started,
            tick.captured_at,
        );
        let mut text = cue_text(&result, &self.band_filter, &observed_text);
        // The scan read the line this area was found by in full, so it is
        // translated at once: by the time the area has read it twice for
        // itself, a short line has left the screen. The area's own reads of
        // that line are the same cue.
        let mut told = false;
        if let Some(line) = self.found_by.clone().filter(|_| found) {
            // The cue queue takes a line it is shown twice.
            if self.caught_up < 2 {
                self.caught_up += 1;
                told = true;
                text = line;
            } else if !result.is_empty() {
                if crate::ocr::scout::fresh(&line, &text) {
                    self.found_by = None;
                } else {
                    text = line;
                }
            }
        }
        if observed_text.is_empty() {
            self.page.clear();
        } else if !told && !reading.eligibility.requires_subtitle_shape() {
            let sent = prompt_source(&text, reading.prompt_chars);
            text = self.page.read(text, &sent, tick.started);
        }
        let rejection = crate::ocr_gate::classify(&text, reading.min_chars, reading.eligibility);
        // An empty picture sometimes reads as a stray character of another
        // script. In an area Meowcal chose itself, that is not a subtitle.
        let stray = found
            && self
                .script
                .as_deref()
                .is_some_and(|script| is_stray(script, &text));
        let readable = (told || !result.is_empty()) && rejection.is_none() && !stray;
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
        if result.is_empty() && !told {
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
            self.heard(&text, tick.started);
            self.notices.translated();
            info!(
                area = self.id,
                "📝 OCR detected ({} chars)",
                text.chars().count()
            );
        }
        observed
    }
}

/// The text a reading is known by. When nothing in it may be translated, what
/// it showed still tells whether the line on screen is there. A sign was left
/// out of the cue, so it is left out here too.
fn cue_text(kept: &OcrResult, filter: &BandFilter, observed: &str) -> String {
    if kept.is_empty() {
        filter.still_there().unwrap_or(observed).to_string()
    } else {
        kept.text.trim().to_string()
    }
}

/// Whether text is a misread of the picture and no line in `script`. A name such
/// as HBO is written in Latin letters in any language, and may be a whole line.
fn is_stray(script: &str, text: &str) -> bool {
    let latin = text.chars().filter(char::is_ascii_alphabetic).count();
    latin < 2 && !crate::ocr::scout::written_in(script, text)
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
            None => {
                let found_by = snapshot
                    .found_by
                    .iter()
                    .find(|(id, _)| *id == area.id)
                    .map(|(_, line)| line.clone());
                Lane::open(
                    area,
                    physical,
                    translators,
                    reading,
                    stop.clone(),
                    now,
                    found_by,
                )
            }
        });
    }
    for lane in open.into_iter().flatten() {
        lane.close().await;
    }
    // Count the actual physical crops, including lanes whose pixels are
    // unchanged this tick. Scans use their own copy of the unmodified mode.
    let supported =
        next.len() == snapshot.areas.len() && directx_layout(next.iter().map(|lane| lane.physical));
    for lane in &mut next {
        lane.readings.set_directx_layout(supported);
    }
    next
}

fn directx_layout(mut crops: impl ExactSizeIterator<Item = CaptureRegion>) -> bool {
    if crops.len() == 2 {
        let [Some(a), Some(b)] = [crops.next(), crops.next()] else {
            return false;
        };
        return meowcal_core::protocol::directx_pair(
            (a.width as u32, a.height as u32),
            (b.width as u32, b.height as u32),
        );
    }
    let (width, height) = meowcal_core::protocol::FOUR_AREA_FRAME;
    crops.len() == 4 && crops.all(|r| (r.width, r.height) == (width as i32, height as i32))
}

#[cfg(test)]
#[path = "capture_lane_layout_tests.rs"]
mod layout_tests;

#[cfg(test)]
#[path = "capture_lane/standing_tests.rs"]
mod standing_tests;
