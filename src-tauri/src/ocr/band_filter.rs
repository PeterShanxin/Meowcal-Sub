// =============================================================================
// BAND_FILTER.RS - the pipeline's one-line view of band selection
// =============================================================================
// Everything the capture loop needs to know about bands, behind a single call,
// so that `commands.rs` gains two lines rather than twenty.
//
// It owns the tracker because the tracker is stateful across frames, and it
// rebuilds it when the frame's coordinate space changes: the region can be
// reselected mid-session, and a band remembered at y=1000 in the old region
// means nothing in the new one.
// =============================================================================

use super::band_tracker::BandTracker;
use super::OcrResult;
use crate::translation_eligibility::Eligibility;
use std::time::{Instant, SystemTime};
use tracing::debug;

pub struct BandFilter {
    tracker: Option<BandTracker>,
    frame_interval_ms: u64,
    started: Instant,
    held_lines: usize,
    confirming: bool,
    still_there: Option<String>,
}

impl BandFilter {
    pub fn new(frame_interval_ms: u64) -> Self {
        Self {
            tracker: None,
            frame_interval_ms: frame_interval_ms.max(1),
            started: Instant::now(),
            held_lines: 0,
            confirming: false,
            still_there: None,
        }
    }

    /// How many lines the last frame's filtering held back.
    ///
    /// The pipeline needs this to tell an empty region from one whose text was
    /// discarded here. Without it the capture loop reached its empty branch and
    /// reported `[FILTER: empty] No text detected`, telling the viewer the same,
    /// while a subtitle was plainly on screen and this filter had just thrown
    /// away 109 lines of it. `ocr_gate` exists so that text is never discarded
    /// silently; the band filter was routing around that. See issue #59.
    pub fn held_lines(&self) -> usize {
        self.held_lines
    }

    pub(crate) fn needs_confirmation(&self) -> bool {
        self.confirming
    }

    /// The dialogue the last frame still showed, when none of it was new. It is
    /// in the order it was translated in, without watermarks and signs.
    pub(crate) fn still_there(&self) -> Option<&str> {
        self.still_there.as_deref()
    }

    /// Why the last frame produced nothing, in the capture loop's own words.
    ///
    /// The per-band detail is already logged above as `[BAND: ...]`; this is the
    /// one word the empty branch needs so that its line agrees with them.
    pub fn skip_reason(&self) -> &'static str {
        if self.held_lines > 0 {
            "band_held"
        } else {
            "empty"
        }
    }

    /// Keep only the lines whose band looks like it carries subtitles.
    ///
    /// A result with no geometry - an OCR path that reports text without
    /// rectangles - passes through untouched. Filtering on absent evidence
    /// would silently blank the overlay for anyone on such a path.
    ///
    /// Every verdict this applies is a claim about how a band *behaves* over
    /// time, so `Eligibility::AnyText` skips it entirely rather than reading it
    /// more leniently: stationary page text is `Static` however long it is
    /// watched, and that is the case the mode exists for. The tracker goes cold
    /// while it is skipped, so switching back requires a newly confirmed cue.
    pub fn apply_captured(
        &mut self,
        result: OcrResult,
        eligibility: Eligibility,
        captured: Instant,
        captured_at: SystemTime,
    ) -> OcrResult {
        self.apply_frame(
            result,
            eligibility,
            captured.saturating_duration_since(self.started).as_millis() as u64,
            captured_at,
        )
    }

    fn apply_frame(
        &mut self,
        result: OcrResult,
        eligibility: Eligibility,
        at_ms: u64,
        captured_at: SystemTime,
    ) -> OcrResult {
        self.held_lines = 0;
        self.confirming = false;
        self.still_there = None;
        if !eligibility.requires_subtitle_shape() {
            self.tracker = None;
            return result;
        }
        if result.lines.is_empty() {
            if let Some(tracker) = &mut self.tracker {
                tracker.observe(&[], &[], at_ms);
            }
            super::band_log::record_gate(&result, at_ms, captured_at, &[], &[]);
            return result;
        }
        if result.boxes.len() != result.lines.len() {
            return result;
        }

        let width = result.frame_width;
        let tracker = match self.tracker.take() {
            Some(tracker) if tracker.region_width() == width => tracker,
            _ => BandTracker::new(width, self.frame_interval_ms),
        };
        self.tracker = Some(tracker);
        let tracker = self.tracker.as_mut().expect("just stored");

        let banding = tracker.observe(&result.lines, &result.boxes, at_ms);
        for decision in banding.decisions.iter().filter(|decision| decision.changed) {
            debug!(
                "[BAND decision] ms={} band={} cue={} raw={:?} settled={:?} new={} recovered={} reason={}",
                at_ms, decision.band_id, decision.cue_id, decision.raw, decision.settled,
                decision.cue_changed, decision.recovered, decision.settled.reason().unwrap_or("admitted")
            );
        }

        let rest: Vec<usize> = if !banding.staying.is_empty() {
            (banding.staying.iter())
                .flat_map(|group| group.lines.iter().copied())
                .collect()
        } else if !banding.standing.is_empty() {
            (0..result.lines.len())
                .filter(|index| !banding.standing.contains(index))
                .collect()
        } else {
            Vec::new()
        };
        if !rest.is_empty() {
            let rest = rest.iter().map(|index| result.lines[*index].clone());
            self.still_there = Some(OcrResult::new(rest.collect()).text.trim().to_string());
        }
        self.held_lines = banding.dropped.iter().map(|band| band.lines).sum();
        for band in &banding.dropped {
            if banding.included.is_empty() && band.verdict == super::band_verdict::Verdict::Glimpsed
            {
                self.confirming = true;
            }
            // Glimpses are held every few seconds all session long; logging each
            // would bury the drops that explain a subtitle actually vanishing.
            if let (true, Some(reason)) = (band.verdict.is_worth_reporting(), band.verdict.reason())
            {
                debug!(
                    "[BAND: {}] held {} line(s) at y {:.0}",
                    reason, band.lines, band.centre_y
                );
            }
        }

        let mut lines = Vec::new();
        let mut boxes = Vec::new();
        for group in &banding.included {
            for index in &group.lines {
                lines.push(result.lines[*index].clone());
                boxes.push(result.boxes[*index]);
            }
        }
        super::band_log::record_gate(&result, at_ms, captured_at, &banding.decisions, &lines);
        OcrResult::with_boxes(lines, boxes, width)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ocr::LineBox;

    const SUBTITLE: Eligibility = Eligibility::SubtitleLike;
    const ANY_TEXT: Eligibility = Eligibility::AnyText;

    #[test]
    fn capture_clock_confirms_frames_delivered_without_a_processing_interval() {
        let origin = Instant::now() + std::time::Duration::from_secs(60);
        let mut filter = BandFilter::new(250);
        filter.started = origin;
        for at in (0..2_000).step_by(250) {
            filter.apply_captured(
                frame(300.0, 600.0, 1),
                SUBTITLE,
                origin + std::time::Duration::from_millis(at),
                SystemTime::UNIX_EPOCH,
            );
        }
        let first = filter.apply_captured(
            frame(300.0, 600.0, 0),
            SUBTITLE,
            origin + std::time::Duration::from_millis(2_000),
            SystemTime::UNIX_EPOCH,
        );
        assert!(first.is_empty());
        assert!(filter.needs_confirmation());
        let second = filter.apply_captured(
            frame(300.0, 600.0, 0),
            SUBTITLE,
            origin + std::time::Duration::from_millis(2_900),
            SystemTime::UNIX_EPOCH + std::time::Duration::from_millis(2_900),
        );
        assert!(!second.is_empty());
        assert!(!filter.needs_confirmation());
    }

    impl BandFilter {
        fn apply(&mut self, result: OcrResult, eligibility: Eligibility) -> OcrResult {
            self.apply_captured(result, eligibility, Instant::now(), SystemTime::UNIX_EPOCH)
        }

        fn apply_at(
            &mut self,
            result: OcrResult,
            eligibility: Eligibility,
            at_ms: u64,
        ) -> OcrResult {
            self.apply_frame(result, eligibility, at_ms, SystemTime::UNIX_EPOCH)
        }
    }

    fn frame(y: f32, width: f32, chars: usize) -> OcrResult {
        let cues = [
            "Please wait by the entrance.",
            "I thought you had already left.",
            "Where were you last night?",
            "We should talk about this tomorrow.",
            "The trains had stopped.",
        ];
        OcrResult::with_boxes(
            vec![cues[chars % cues.len()].to_owned()],
            vec![LineBox {
                x: 700.0,
                y,
                width,
                height: 39.0,
            }],
            1832.0,
        )
    }

    #[test]
    fn a_result_without_geometry_passes_through_untouched() {
        let mut filter = BandFilter::new(250);
        let plain = OcrResult::new(vec!["a subtitle".to_string()]);
        assert_eq!(filter.apply(plain, SUBTITLE).text, "a subtitle");
    }

    #[test]
    fn an_empty_result_stays_empty() {
        let mut filter = BandFilter::new(250);
        assert!(filter.apply(OcrResult::empty(), SUBTITLE).is_empty());
    }

    #[test]
    fn a_band_that_behaves_like_a_subtitle_survives() {
        let mut filter = BandFilter::new(250);
        let mut last = OcrResult::empty();
        // A new cue every eight frames is one every two seconds at this
        // interval, which is dialogue. Changing every frame would be credits.
        for step in 0..40 {
            let cue = step / 8 % 5;
            last = filter.apply_at(
                frame(1000.0, 300.0 + cue as f32 * 60.0, 20 + cue),
                SUBTITLE,
                step as u64 * 250,
            );
        }
        assert!(!last.is_empty(), "a subtitle band must keep being read");
    }

    // The pipeline reports one of these to the viewer and writes it to the log,
    // and they mean opposite things: nothing was on screen, or something was and
    // this filter discarded it. Reporting the second as the first is why the
    // ninety-second blackout in #59 survived to 0.6.6 undiagnosed.
    #[test]
    fn a_held_frame_is_not_reported_as_an_empty_one() {
        let mut filter = BandFilter::new(250);

        filter.apply(OcrResult::empty(), SUBTITLE);
        assert_eq!(filter.held_lines(), 0);
        assert_eq!(filter.skip_reason(), "empty");

        // One sighting of a band nothing is known about is held as a glimpse -
        // the result is empty, but text was read and thrown away here.
        let held = filter.apply(frame(1000.0, 300.0, 20), SUBTITLE);
        assert!(held.is_empty(), "the frame should come back empty");
        assert_eq!(filter.held_lines(), 1);
        assert_eq!(filter.skip_reason(), "band_held");
        assert!(filter.needs_confirmation());
        filter.apply(OcrResult::empty(), SUBTITLE);
        assert!(!filter.needs_confirmation());
        filter.apply(frame(1000.0, 300.0, 22), SUBTITLE);
        assert!(filter.needs_confirmation());
        filter.apply(frame(1000.0, 300.0, 23), ANY_TEXT);
        assert!(!filter.needs_confirmation());
    }

    // Reselecting the region changes the coordinate space, so a band remembered
    // at a height in the old one must not be applied to the new one.
    #[test]
    fn changing_the_frame_size_starts_the_bands_over() {
        let mut filter = BandFilter::new(250);
        for step in 0..40 {
            filter.apply_at(frame(1000.0, 300.0, 20), SUBTITLE, step * 250);
        }
        let mut narrower = frame(1000.0, 300.0, 20);
        narrower.frame_width = 900.0;
        // A brand new tracker knows nothing, so it holds the first sighting
        // back as a glimpse rather than applying the old band's verdict.
        assert!(filter.apply_at(narrower, SUBTITLE, 10_000).is_empty());
    }

    // Page text, application UI, and slides hold still and hold the same words,
    // which is exactly the `Static` verdict. Subtitle-aware mode must drop it
    // and general mode must keep it, or the setting changes nothing that
    // matters.
    #[test]
    fn stationary_text_is_held_for_subtitles_and_kept_for_any_text() {
        let mut subtitles = BandFilter::new(250);
        let mut anything = BandFilter::new(250);
        let mut last_subtitles = OcrResult::empty();
        let mut last_anything = OcrResult::empty();
        for step in 0..40 {
            last_subtitles = subtitles.apply_at(frame(1000.0, 300.0, 20), SUBTITLE, step * 250);
            last_anything = anything.apply_at(frame(1000.0, 300.0, 20), ANY_TEXT, step * 250);
        }
        assert!(
            last_subtitles.is_empty(),
            "unchanging text is not a subtitle"
        );
        assert!(subtitles.held_lines() > 0);
        assert!(!last_anything.is_empty(), "general text must survive");
        assert_eq!(anything.held_lines(), 0);
        assert_eq!(anything.skip_reason(), "empty");
    }

    // Nothing here invents text: an empty frame is still empty, whatever the
    // pipeline has been asked to translate.
    #[test]
    fn any_text_mode_still_reports_an_empty_frame_as_empty() {
        let mut filter = BandFilter::new(250);
        assert!(filter.apply(OcrResult::empty(), ANY_TEXT).is_empty());
        assert_eq!(filter.held_lines(), 0);
        assert_eq!(filter.skip_reason(), "empty");
    }
}
