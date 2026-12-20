//! The full-screen scan that looks for subtitle areas during a session.
//!
//! `ocr::scout` decides what a subtitle looks like. This module gives it frames:
//! it decides when a scan is due, shrinks the monitor frame, has it read beside
//! the session so the areas are not kept waiting, and maps the recognised
//! lines back to the logical pixels that areas are measured in.

use crate::capture::CaptureResult;
use crate::capture_scan_bands::{spans, Bands};
pub use crate::capture_shown::Shown;
use crate::capture_target::CaptureMonitor;
use crate::config::CaptureRegion;
use crate::ocr::scout::{Candidate, Scout, ScoutLine};
use crate::ocr::{CoreOcr, RecognitionMode};
use crate::sync_utils::lock_or_recover;
use std::time::{Duration, Instant};

/// Scan width limits in pixels. Below the lower one small subtitles stop
/// reading; above the upper one a scan costs more than the areas it finds.
/// Once the session has an area, scans watch for another at the lower limit:
/// a band that size is read in the pause between two reads of the areas, so
/// they are not kept waiting. A scan has to see where text is and when it
/// changes; reading it exactly is the area's job.
const SCAN_WIDTH: std::ops::RangeInclusive<f64> = 1024.0..=1600.0;
/// Share of the logical width a scan keeps. Subtitles read well below their
/// drawn size; the page furniture a scan does not need is the first to go.
const SCAN_SCALE: f64 = 0.8;

/// Time between scans. With no area yet the scan is the only work there is.
const SEARCHING_EVERY: Duration = Duration::from_millis(700);
/// After this long without an area, this part of the picture has no
/// subtitles: reading a moving picture this often costs as much as
/// translating one, so scan less.
const SEARCHING_PATIENCE: Duration = Duration::from_secs(30);
const IDLE_EVERY: Duration = Duration::from_millis(1_500);
/// Early in a session a second subtitle position is still likely to appear.
const SETTLING_FOR: Duration = Duration::from_secs(20);
/// With areas a scan goes band by band; these are the time a whole pass takes.
const SETTLING_EVERY: Duration = Duration::from_millis(2_000);
const SETTLED_EVERY: Duration = Duration::from_secs(5);
/// With every found area busy and no room for another, a pass can only
/// resize an area or see a subtitle that has no place.
const FOLLOWING_EVERY: Duration = Duration::from_secs(12);

/// What a scan could still do for the session.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Watch {
    /// No area yet.
    Searching,
    /// Another area may be found, or a found one is quiet and may give way.
    Looking,
    /// No room for another area, and every found one is showing subtitles.
    Following,
    /// No room, and every area is the user's: a scan can change nothing.
    Closed,
}

pub(crate) struct Scan {
    scout: Scout,
    monitor: CaptureMonitor,
    logical: (i32, i32),
    started: Instant,
    last: Option<Instant>,
    /// Start of the current uninterrupted search without an area.
    searching_since: Option<Instant>,
    bands: Bands,
    /// The band the next read takes.
    next: usize,
    /// How many bands a frame is read in.
    pieces: u32,
    pending: Option<tokio::sync::oneshot::Receiver<Read>>,
}

impl Scan {
    /// `source_language` narrows the search to text in that language's script.
    pub(crate) fn new(monitor: &CaptureMonitor, source_language: &str, now: Instant) -> Self {
        let logical = logical_size(monitor);
        let script = crate::language_catalog::cached_language(source_language)
            .map(|language| language.script.clone());
        let physical = (
            monitor.bounds.width.max(0) as u32,
            monitor.bounds.height.max(0) as u32,
        );
        let pieces = spans(scan_size(physical.0, physical.1, logical.0, true).1).len() as u32;
        Self {
            next: 0,
            pieces: pieces.max(1),
            scout: Scout::new(logical.0, logical.1).reading(script),
            monitor: monitor.clone(),
            logical,
            started: now,
            last: None,
            searching_since: Some(now),
            bands: Bands::default(),
            pending: None,
        }
    }

    /// Whether a read is still under way.
    pub(crate) fn reading(&self) -> bool {
        self.pending.is_some()
    }

    /// Whether to read the whole screen on this tick.
    pub(crate) fn due(&mut self, now: Instant, watch: Watch, enabled: bool) -> bool {
        if enabled && watch == Watch::Searching {
            self.searching_since.get_or_insert(now);
        } else {
            self.searching_since = None;
        }
        if !enabled || self.pending.is_some() || watch == Watch::Closed {
            return false;
        }
        let every = if watch == Watch::Searching {
            if self
                .searching_since
                .is_some_and(|since| now.saturating_duration_since(since) >= SEARCHING_PATIENCE)
            {
                IDLE_EVERY
            } else {
                SEARCHING_EVERY
            }
        } else if now.saturating_duration_since(self.started) < SETTLING_FOR {
            SETTLING_EVERY / self.pieces
        } else if watch == Watch::Following {
            FOLLOWING_EVERY / self.pieces
        } else {
            SETTLED_EVERY / self.pieces
        };
        self.last
            .is_none_or(|last| now.saturating_duration_since(last) >= every)
    }

    /// Start reading a frame of the whole monitor. The read runs beside the
    /// session; `collect` takes what it found.
    ///
    /// With no area yet the whole frame is read. With areas, one band is: Core
    /// reads one picture at a time, and a band is short enough that the areas
    /// keep their pace.
    pub(crate) fn start(
        &mut self,
        frame: &CaptureResult,
        ocr: &CoreOcr,
        mode: RecognitionMode,
        areas: usize,
        now: Instant,
    ) {
        self.last = Some(now);
        let (width, height) = scan_size(frame.width, frame.height, self.logical.0, areas > 0);
        let spans = spans(height);
        let wanted = if areas == 0 {
            self.next = 0;
            0..spans.len()
        } else {
            let index = self.next % spans.len();
            self.next = index + 1;
            index..index + 1
        };
        let whole = wanted.end == spans.len();
        let mut cuts = Vec::with_capacity(wanted.len());
        for index in wanted {
            let (top, bottom) = spans[index];
            let Some(cut) = band(frame, (width, height), top, bottom) else {
                tracing::warn!("⚠️ Subtitle scan failed: scan frame");
                return;
            };
            cuts.push((index, cut));
        }
        // The bands are already at the size they should be read at.
        let reader = ocr.clone().for_capture_scale(1.0);
        let mut bands = std::mem::take(&mut self.bands);
        let (done, pending) = tokio::sync::oneshot::channel();
        tauri::async_runtime::spawn(async move {
            let mut failure = None;
            for (index, cut) in cuts {
                if let Err(error) = bands.read(index, &cut, width, height, &reader, mode).await {
                    failure = Some(error);
                    break;
                }
            }
            let _ = done.send(Read {
                bands,
                failure,
                whole,
                width,
                at: now,
            });
        });
        self.pending = Some(pending);
    }

    /// Add the subtitle areas a finished read shows to the session. A read
    /// that failed is handed back for the session's reader to recover from.
    pub(crate) fn collect(
        &mut self,
        app: &tauri::AppHandle,
        shown: &Shown,
    ) -> Option<crate::ocr::OcrError> {
        use tokio::sync::oneshot::error::TryRecvError;
        let read = match self.pending.as_mut().map(|pending| pending.try_recv()) {
            None | Some(Err(TryRecvError::Empty)) => return None,
            Some(Err(TryRecvError::Closed)) => {
                self.pending = None;
                return None;
            }
            Some(Ok(read)) => read,
        };
        self.pending = None;
        self.bands = read.bands;
        if let Some((error, what)) = read.failure {
            tracing::warn!("⚠️ {}: {}", what, error);
            return Some(error);
        }
        // The scout is shown the screen once every band has been read again,
        // so it counts scans the way it would with whole frames.
        if !read.whole {
            return None;
        }
        let lines = self.bands.lines();
        let state = tauri::Manager::state::<crate::app_state::AppState>(app);
        // An overlay kept out of the capture hides nothing beneath it, and
        // text that reads like a translation is then the source's own.
        let hidden =
            tauri::Manager::try_state::<crate::overlay::window_capture::OverlayCapture>(app)
                .is_some_and(|capture| capture.excluded());
        let own = if hidden {
            Vec::new()
        } else {
            lock_or_recover(&state.overlay_surfaces).clone()
        };
        let windows = crate::capture_shown::OwnWindows::on(app, &self.monitor);
        let shown = (!hidden).then_some(shown);
        let candidates = self.observe(lines, read.width, shown, &own, &windows, read.at);
        let mut areas = lock_or_recover(&state.areas);
        for candidate in candidates {
            let region = windows.above_taskbar(candidate.region);
            match areas.offer_found(region, &candidate.text, candidate.lively, read.at) {
                Some(id) => tracing::info!(
                    area = id,
                    lively = candidate.lively,
                    ?region,
                    "Subtitle area found"
                ),
                None => drop(areas.fit_found(region, candidate.settled)),
            }
        }
        None
    }

    /// Hand the scout the lines of a frame `width` pixels wide.
    fn observe(
        &mut self,
        lines: Vec<ScoutLine>,
        width: u32,
        shown: Option<&Shown>,
        own: &[CaptureRegion],
        windows: &crate::capture_shown::OwnWindows,
        at: Instant,
    ) -> Vec<Candidate> {
        let to_logical = self.logical.0 as f32 / width.max(1) as f32;
        let lines: Vec<ScoutLine> = lines
            .into_iter()
            .filter(|line| !shown.is_some_and(|shown| shown.holds(&line.text)))
            .map(|line| ScoutLine {
                text: line.text,
                x: line.x * to_logical,
                y: line.y * to_logical,
                width: line.width * to_logical,
                height: line.height * to_logical,
            })
            .filter(|line| !own.iter().any(|surface| covers(surface, line)))
            .filter(|line| !windows.shows(line.x + line.width / 2.0, line.y + line.height / 2.0))
            .collect();
        let at_ms = at.saturating_duration_since(self.started).as_millis() as u64;
        self.scout.observe(&lines, at_ms)
    }
}

/// What a finished read hands back.
struct Read {
    bands: Bands,
    failure: Option<crate::capture_scan_bands::Failure>,
    /// Whether the read ended a pass over every band.
    whole: bool,
    width: u32,
    at: Instant,
}

/// Whether a line's middle is on one of Meowcal's own surfaces.
fn covers(surface: &CaptureRegion, line: &ScoutLine) -> bool {
    let (x, y) = (line.x + line.width / 2.0, line.y + line.height / 2.0);
    x >= surface.x as f32
        && x <= (surface.x + surface.width) as f32
        && y >= surface.y as f32
        && y <= (surface.y + surface.height) as f32
}

/// The monitor's size in the logical pixels areas are measured in.
pub(crate) fn logical_size(monitor: &CaptureMonitor) -> (i32, i32) {
    let scale = if monitor.scale_factor.is_finite() && monitor.scale_factor > 0.0 {
        monitor.scale_factor
    } else {
        1.0
    };
    (
        (f64::from(monitor.bounds.width) / scale).ceil() as i32,
        (f64::from(monitor.bounds.height) / scale).ceil() as i32,
    )
}

/// Rows `top..bottom` of the frame as it looks shrunk to `size`.
fn band(frame: &CaptureResult, size: (u32, u32), top: u32, bottom: u32) -> Option<Vec<u8>> {
    if size.1 == 0 || !frame.is_valid() {
        return None;
    }
    let row = frame.width as usize * 4;
    let from = (u64::from(top) * u64::from(frame.height) / u64::from(size.1)) as usize;
    let to = (u64::from(bottom) * u64::from(frame.height)).div_ceil(u64::from(size.1)) as usize;
    let rows = frame
        .data
        .get(from * row..to.min(frame.height as usize) * row)?;
    let height = (rows.len() / row) as u32;
    if (size.0, bottom - top) == (frame.width, height) {
        return Some(rows.to_vec());
    }
    crate::ocr::frame_budget::scale_bgra(rows, frame.width, height, size.0, bottom - top)
}

fn scan_size(width: u32, height: u32, logical_width: i32, watching: bool) -> (u32, u32) {
    let wanted = if watching {
        *SCAN_WIDTH.start()
    } else {
        (f64::from(logical_width) * SCAN_SCALE).clamp(*SCAN_WIDTH.start(), *SCAN_WIDTH.end())
    };
    if wanted >= f64::from(width) || width == 0 {
        return (width, height);
    }
    let scaled_height = (f64::from(height) * wanted / f64::from(width)).round() as u32;
    (wanted as u32, scaled_height.max(1))
}

/// Cut `region` out of a frame whose top-left corner is at `origin`. Both are
/// physical monitor pixels.
pub(crate) fn crop(
    frame: &CaptureResult,
    origin: (i32, i32),
    region: CaptureRegion,
) -> Option<CaptureResult> {
    let left = usize::try_from(region.x - origin.0).ok()?;
    let top = usize::try_from(region.y - origin.1).ok()?;
    let width = usize::try_from(region.width).ok().filter(|w| *w > 0)?;
    let height = usize::try_from(region.height).ok().filter(|h| *h > 0)?;
    let (frame_width, frame_height) = (frame.width as usize, frame.height as usize);
    if left + width > frame_width || top + height > frame_height || !frame.is_valid() {
        return None;
    }
    if (left, top, width, height) == (0, 0, frame_width, frame_height) {
        return Some(CaptureResult::new(
            frame.data.clone(),
            frame.width,
            frame.height,
        ));
    }
    let mut data = Vec::with_capacity(width * height * 4);
    for row in top..top + height {
        let start = (row * frame_width + left) * 4;
        data.extend_from_slice(&frame.data[start..start + width * 4]);
    }
    Some(CaptureResult::new(data, width as u32, height as u32))
}

/// The smallest rectangle that holds every region.
pub(crate) fn union(regions: impl IntoIterator<Item = CaptureRegion>) -> Option<CaptureRegion> {
    regions.into_iter().reduce(|a, b| {
        let x = a.x.min(b.x);
        let y = a.y.min(b.y);
        CaptureRegion::new(
            x,
            y,
            (a.x + a.width).max(b.x + b.width) - x,
            (a.y + a.height).max(b.y + b.height) - y,
        )
    })
}

#[cfg(test)]
#[path = "capture_scan_tests.rs"]
mod tests;
