//! The full-screen scan that looks for subtitle areas during a session.
//!
//! `ocr::scout` decides what a subtitle looks like. This module gives it frames:
//! it decides when a scan is due, shrinks the monitor frame to a size that
//! reads in a fraction of a second, and maps the recognised lines back to the
//! logical pixels that areas are measured in.

use crate::capture::CaptureResult;
use crate::capture_target::CaptureMonitor;
use crate::config::CaptureRegion;
use crate::ocr::scout::{identity, Candidate, Scout, ScoutLine};
use crate::ocr::{CoreOcr, OcrError, RecognitionMode};
use crate::sync_utils::lock_or_recover;
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Scan width limits in pixels. Below the lower one small subtitles stop
/// reading; above the upper one a scan costs more than the areas it finds.
const SCAN_WIDTH: std::ops::RangeInclusive<f64> = 1024.0..=1600.0;
/// Share of the logical width a scan keeps. Subtitles read well below their
/// drawn size; the page furniture a scan does not need is the first to go.
const SCAN_SCALE: f64 = 0.8;

/// Time between scans. With no area yet the scan is the only work there is.
const SEARCHING_EVERY: Duration = Duration::from_millis(700);
/// After this long with nothing found, a still screen is likely. Scan less.
const SEARCHING_PATIENCE: Duration = Duration::from_secs(30);
const IDLE_EVERY: Duration = Duration::from_millis(1_500);
/// Early in a session a second subtitle position is still likely to appear.
const SETTLING_FOR: Duration = Duration::from_secs(20);
const SETTLING_EVERY: Duration = Duration::from_millis(1_500);
const SETTLED_EVERY: Duration = Duration::from_secs(4);

/// The translations on screen a moment ago. When the overlay is visible to
/// screen capture, a scan reads Meowcal's own plates; they must not be found
/// as subtitles.
#[derive(Clone, Default)]
pub struct Shown(Arc<Mutex<VecDeque<String>>>);

impl Shown {
    const KEPT: usize = 24;

    pub fn add(&self, text: &str) {
        let text = identity(text);
        if text.is_empty() {
            return;
        }
        let mut shown = lock_or_recover(&self.0);
        if shown.len() == Self::KEPT {
            shown.pop_front();
        }
        shown.push_back(text);
    }

    pub fn holds(&self, text: &str) -> bool {
        let text = identity(text);
        text.chars().count() >= 2
            && lock_or_recover(&self.0)
                .iter()
                .any(|shown| shown.contains(&text) || text.contains(shown.as_str()))
    }
}

pub(crate) struct Scan {
    scout: Scout,
    logical: (i32, i32),
    started: Instant,
    last: Option<Instant>,
    last_text: Instant,
}

impl Scan {
    /// `source_language` narrows the search to text in that language's script.
    pub(crate) fn new(monitor: &CaptureMonitor, source_language: &str, now: Instant) -> Self {
        let logical = logical_size(monitor);
        let script = crate::language_catalog::cached_language(source_language)
            .map(|language| language.script.clone());
        Self {
            scout: Scout::new(logical.0, logical.1).reading(script),
            logical,
            started: now,
            last: None,
            last_text: now,
        }
    }

    /// Whether to read the whole screen on this tick.
    pub(crate) fn due(&self, now: Instant, areas: usize) -> bool {
        let every = if areas == 0 {
            if now.saturating_duration_since(self.last_text) >= SEARCHING_PATIENCE {
                IDLE_EVERY
            } else {
                SEARCHING_EVERY
            }
        } else if now.saturating_duration_since(self.started) < SETTLING_FOR {
            SETTLING_EVERY
        } else {
            SETTLED_EVERY
        };
        self.last
            .is_none_or(|last| now.saturating_duration_since(last) >= every)
    }

    /// Read a frame of the whole monitor and add the subtitle areas it shows
    /// to the session.
    pub(crate) async fn find(
        &mut self,
        app: &tauri::AppHandle,
        frame: &CaptureResult,
        ocr: &CoreOcr,
        mode: &RecognitionMode,
        shown: &Shown,
        now: Instant,
    ) {
        let state = tauri::Manager::state::<crate::app_state::AppState>(app);
        let own = lock_or_recover(&state.overlay_surfaces).clone();
        let candidates = match self.read(frame, ocr, mode, shown, &own, now).await {
            Ok(candidates) => candidates,
            Err((error, what)) => {
                tracing::warn!("⚠️ {}: {}", what, error);
                return;
            }
        };
        let mut areas = lock_or_recover(&state.areas);
        for candidate in candidates {
            if let Some(id) = areas.offer_found(candidate.region, now) {
                tracing::info!(
                    area = id,
                    lively = candidate.lively,
                    region = ?candidate.region,
                    "Subtitle area found"
                );
            } else {
                areas.grow_found(candidate.region);
            }
        }
    }

    async fn read(
        &mut self,
        frame: &CaptureResult,
        ocr: &CoreOcr,
        mode: &RecognitionMode,
        shown: &Shown,
        own: &[CaptureRegion],
        now: Instant,
    ) -> Result<Vec<Candidate>, (OcrError, &'static str)> {
        self.last = Some(now);
        let (width, height) = scan_size(frame.width, frame.height, self.logical.0);
        let scaled;
        let pixels = if (width, height) == (frame.width, frame.height) {
            &frame.data
        } else {
            scaled = crate::ocr::frame_budget::scale_bgra(
                &frame.data,
                frame.width,
                frame.height,
                width,
                height,
            )
            .ok_or((
                OcrError::InvalidImage("scan frame".to_owned()),
                "Subtitle scan failed",
            ))?;
            &scaled
        };
        // The frame is already at the size it should be read at.
        let reader = ocr.clone().for_capture_scale(1.0);
        let result = mode.recognize(&reader, pixels, width, height).await?;
        if result.boxes.len() != result.lines.len() || result.frame_width <= 0.0 {
            return Ok(Vec::new());
        }
        let to_logical = self.logical.0 as f32 / result.frame_width;
        let lines: Vec<ScoutLine> = result
            .lines
            .iter()
            .zip(&result.boxes)
            .filter(|(text, _)| !shown.holds(text))
            .map(|(text, area)| ScoutLine {
                text: text.clone(),
                x: area.x * to_logical,
                y: area.y * to_logical,
                width: area.width * to_logical,
                height: area.height * to_logical,
            })
            .filter(|line| !own.iter().any(|surface| covers(surface, line)))
            .collect();
        if !lines.is_empty() {
            self.last_text = now;
        }
        let at_ms = now.saturating_duration_since(self.started).as_millis() as u64;
        Ok(self.scout.observe(&lines, at_ms))
    }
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

fn scan_size(width: u32, height: u32, logical_width: i32) -> (u32, u32) {
    let wanted =
        (f64::from(logical_width) * SCAN_SCALE).clamp(*SCAN_WIDTH.start(), *SCAN_WIDTH.end());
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
mod tests {
    use super::*;

    fn frame(width: u32, height: u32) -> CaptureResult {
        let data = (0..width * height)
            .flat_map(|pixel| [(pixel % width) as u8, (pixel / width) as u8, 0, 255])
            .collect();
        CaptureResult::new(data, width, height)
    }

    #[test]
    fn a_crop_takes_its_pixels_from_the_right_place_in_the_frame() {
        let cut = crop(&frame(8, 6), (100, 50), CaptureRegion::new(102, 51, 3, 2)).unwrap();
        assert_eq!((cut.width, cut.height), (3, 2));
        assert!(cut.is_valid());
        // Blue carries the source column, green the source row.
        assert_eq!(&cut.data[..4], &[2, 1, 0, 255]);
        assert_eq!(&cut.data[cut.data.len() - 4..], &[4, 2, 0, 255]);
    }

    #[test]
    fn a_crop_outside_the_frame_is_refused() {
        let source = frame(8, 6);
        for region in [
            CaptureRegion::new(99, 50, 3, 2),
            CaptureRegion::new(106, 50, 3, 2),
            CaptureRegion::new(100, 55, 3, 2),
            CaptureRegion::new(100, 50, 0, 2),
        ] {
            assert!(crop(&source, (100, 50), region).is_none());
        }
    }

    #[test]
    fn the_union_holds_every_region() {
        assert_eq!(
            union([
                CaptureRegion::new(100, 900, 800, 100),
                CaptureRegion::new(300, 40, 1000, 120),
            ]),
            Some(CaptureRegion::new(100, 40, 1200, 960))
        );
        assert_eq!(union([]), None);
    }

    #[test]
    fn a_scan_shrinks_a_large_screen_and_leaves_a_small_one_alone() {
        // 4K at 200 %: 1920 logical pixels wide.
        assert_eq!(scan_size(3840, 2160, 1920), (1536, 864));
        // A wide logical desktop stops at the upper limit.
        assert_eq!(scan_size(3440, 1440, 3440), (1600, 670));
        // A small screen is read as it is.
        assert_eq!(scan_size(1280, 720, 1280), (1024, 576));
        assert_eq!(scan_size(1000, 600, 1000), (1000, 600));
    }

    #[test]
    fn text_on_meowcals_own_surfaces_is_not_scanned() {
        let island = CaptureRegion::new(700, 880, 420, 46);
        let line = |x: f32, y: f32| ScoutLine {
            text: "English to Chinese".into(),
            x,
            y,
            width: 200.0,
            height: 24.0,
        };
        assert!(covers(&island, &line(760.0, 890.0)));
        assert!(!covers(&island, &line(760.0, 960.0)));
        assert!(!covers(&island, &line(1200.0, 890.0)));
    }

    #[test]
    fn scans_are_frequent_while_searching_and_rare_once_settled() {
        let monitor = CaptureMonitor {
            device_id: "display".into(),
            bounds: CaptureRegion::new(0, 0, 1920, 1080),
            scale_factor: 1.0,
        };
        let start = Instant::now();
        let mut scan = Scan::new(&monitor, "en", start);
        assert!(scan.due(start, 0), "the first scan runs at once");
        scan.last = Some(start);
        assert!(!scan.due(start + Duration::from_millis(500), 0));
        assert!(scan.due(start + Duration::from_millis(700), 0));
        assert!(!scan.due(start + Duration::from_millis(700), 1));
        assert!(scan.due(start + Duration::from_millis(1_500), 1));
        scan.last = Some(start + Duration::from_secs(30));
        assert!(!scan.due(start + Duration::from_secs(33), 1));
        assert!(scan.due(start + Duration::from_secs(34), 1));
        // Nothing to read for a long time: the screen is probably still.
        assert!(!scan.due(start + Duration::from_secs(31), 0));
        assert!(scan.due(start + Duration::from_millis(31_500), 0));
    }

    #[test]
    fn a_translation_just_shown_is_recognised_as_meowcals_own_text() {
        let shown = Shown::default();
        shown.add("我从没说过这很容易。");
        assert!(shown.holds("我从没说过这很容易"));
        assert!(
            shown.holds("从没说过这很"),
            "a partly read plate still matches"
        );
        assert!(!shown.holds("完全不同的一句话"));
        assert!(!shown.holds("。"));
    }
}
