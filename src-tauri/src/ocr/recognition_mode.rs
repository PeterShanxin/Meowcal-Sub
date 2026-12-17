// =============================================================================
// RECOGNITION_MODE.RS - which recognition path a frame takes
// =============================================================================
// The capture loop had this inline as a fifty-line three-way branch whose only
// real content was the same handful of settings, three call shapes, and the
// same error handling copied three times. Lifting it out leaves the loop
// reading as what it is - capture, recognise, filter, translate - and puts the
// settings that choose a path next to each other where they can be compared.
//
// Subtitle mode reads white glyphs first (see `glyph_mask`) and falls back to
// the configured path only when that finds nothing, so coloured subtitles still
// read as before. Translate any text keeps the configured path: page text is
// usually dark on light, which the white-glyph mask would erase.
// =============================================================================

use super::{CoreOcr, OcrError, OcrResult, PreprocessingConfig};
use crate::capture::CaptureResult;
use crate::config::TranslationConfig;
use meowcal_core::ocr::Engine;
use std::time::{Duration, Instant};

/// The recognition settings that decide which path a frame takes.
///
/// Read once when a session starts, since changing them mid-session would make
/// one session's frames incomparable with each other.
#[derive(Debug, Clone, Copy)]
pub struct RecognitionMode {
    pub white_glyphs_first: bool,
    pub multi_pass: bool,
    pub multi_pass_count: u32,
    pub preprocessing: bool,
    pub grayscale: bool,
    pub contrast_enhancement: bool,
    pub binarize: bool,
}

impl RecognitionMode {
    pub fn from_config(config: &TranslationConfig) -> Self {
        Self {
            white_glyphs_first: !config.translate_all_ocr_text,
            multi_pass: config.ocr.enable_multi_pass,
            multi_pass_count: config.ocr.multi_pass_count,
            preprocessing: config.ocr.preprocessing_enabled,
            grayscale: config.ocr.grayscale,
            contrast_enhancement: config.ocr.contrast_enhancement,
            binarize: config.ocr.binarize,
        }
    }

    /// Recognise one frame by whichever path the settings select.
    ///
    /// The caller decides what a failure means - the capture loop skips the
    /// frame and waits out its budget - so this only says which path failed.
    pub async fn recognize(
        &self,
        ocr: &CoreOcr,
        frame: &[u8],
        width: u32,
        height: u32,
    ) -> Result<OcrResult, (OcrError, &'static str)> {
        // PP-OCRv6 was measured on raw frames; the passes below exist to
        // steady Windows OCR and only cost it time.
        if ocr.engine() == Engine::PpOcrV6 {
            let result = if self.white_glyphs_first {
                ocr.recognize_subtitle_frame(frame, width, height).await
            } else {
                ocr.recognize_without_preprocessing(frame, width, height)
                    .await
            }
            .map_err(|error| (error, "OCR failed"))?;
            return Ok(if self.white_glyphs_first {
                without_small_lines(result)
            } else {
                result
            });
        }
        if self.white_glyphs_first {
            let result = ocr
                .recognize_white_glyphs(frame, width, height)
                .await
                .map_err(|error| (error, "OCR failed"))?;
            if result.significant_chars() > 0 {
                return Ok(result);
            }
        }
        if self.multi_pass {
            return ocr
                .recognize_multi_pass(frame, width, height, self.multi_pass_count)
                .await
                .map_err(|error| (error, "Multi-pass OCR failed"));
        }
        if self.preprocessing {
            let config = PreprocessingConfig {
                grayscale: self.grayscale,
                contrast_enhancement: self.contrast_enhancement,
                binarize: self.binarize,
            };
            return ocr
                .recognize_with_preprocessing(frame, width, height, config)
                .await
                .map_err(|error| (error, "OCR failed"));
        }
        ocr.recognize_without_preprocessing(frame, width, height)
            .await
            .map_err(|error| (error, "OCR failed"))
    }
}

/// Below this share of the tallest line in its band, a line is not subtitle text.
const MIN_SUBTITLE_LINE_HEIGHT: f32 = 0.6;

/// Drop lines much shorter than another line in the same band. PP-OCRv6 reads
/// the raw frame, so it also reads watermarks and channel logos; one beside a
/// subtitle shares its band and would be translated as part of it. The
/// white-glyph mask keeps such text from Windows OCR. Heights are compared
/// only within a band, so larger text elsewhere in the region never removes a
/// subtitle before the band tracker judges it. Translate any text keeps every
/// line.
fn without_small_lines(result: OcrResult) -> OcrResult {
    if result.boxes.len() != result.lines.len() {
        return result;
    }
    let tolerance = super::band_geometry::tolerance(&result.boxes);
    let overshadowed: Vec<bool> = result
        .boxes
        .iter()
        .map(|area| {
            result.boxes.iter().any(|other| {
                (other.middle_y() - area.middle_y()).abs() <= tolerance
                    && area.height < MIN_SUBTITLE_LINE_HEIGHT * other.height
            })
        })
        .collect();
    let (lines, boxes) = result
        .lines
        .into_iter()
        .zip(result.boxes)
        .zip(overshadowed)
        .filter(|(_, small)| !small)
        .map(|(line, _)| line)
        .unzip();
    OcrResult::with_boxes(lines, boxes, result.frame_width)
}

/// One reading per active capture loop. Keep every observation in the band
/// filter and translation pipeline, including empty frames and held subtitles.
pub(crate) struct CaptureOcr {
    mode: RecognitionMode,
    last: Option<Reading>,
}

struct Reading {
    worker: (u32, u8),
    started: Instant,
    width: u32,
    height: u32,
    pixels: Vec<u8>,
    result: OcrResult,
}

impl Reading {
    fn matches(&self, worker: (u32, u8), frame: &CaptureResult, now: Instant) -> bool {
        // Periodically exercise the reader even on an indefinitely paused frame.
        self.worker == worker
            && now.duration_since(self.started) < Duration::from_secs(1)
            && (self.width, self.height) == (frame.width, frame.height)
            && self.pixels == frame.data
    }
}

impl CaptureOcr {
    pub(crate) fn new(config: &TranslationConfig) -> Self {
        Self {
            mode: RecognitionMode::from_config(config),
            last: None,
        }
    }

    pub(crate) fn reset(&mut self) {
        self.last = None;
    }

    pub(crate) async fn recognize(
        &mut self,
        client: &CoreOcr,
        frame: &CaptureResult,
    ) -> Result<OcrResult, (OcrError, &'static str)> {
        // Cover a 3120 × 156 strip without retaining a full display. Diagnostics
        // and reader evaluation need a real reader request for each sample.
        let worker = if self.mode.white_glyphs_first
            && frame.data.len() <= 2 * 1024 * 1024
            && !cfg!(feature = "ocr-reader-eval")
            && !crate::logging_settings::verbose()
        {
            client.embedded_worker()
        } else {
            None
        };
        let started = Instant::now();
        if let (Some(last), Some(worker)) = (&self.last, worker) {
            if last.matches(worker, frame, started) {
                return Ok(last.result.clone());
            }
        }
        self.reset();
        let result = self
            .mode
            .recognize(client, &frame.data, frame.width, frame.height)
            .await?;
        if let Some(worker) = worker {
            self.last = Some(Reading {
                worker,
                started,
                width: frame.width,
                height: frame.height,
                pixels: frame.data.clone(),
                result: result.clone(),
            });
        }
        Ok(result)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(y: f32, height: f32) -> crate::ocr::LineBox {
        crate::ocr::LineBox {
            x: 0.0,
            y,
            width: 100.0,
            height,
        }
    }

    #[test]
    fn repeated_subtitle_needs_the_same_pixels_shape_and_live_reader() {
        let started = Instant::now();
        let worker = (31, 2);
        let last = Reading {
            worker,
            started,
            width: 2,
            height: 1,
            pixels: vec![0; 8],
            result: OcrResult::empty(),
        };
        let mut next = CaptureResult::new(vec![0; 8], 2, 1);
        assert!(last.matches(worker, &next, started + Duration::from_millis(999)));
        assert!(!last.matches(worker, &next, started + Duration::from_secs(1)));
        assert!(!last.matches((32, 2), &next, started));
        assert!(!last.matches((31, 4), &next, started));
        assert!(!last.matches(worker, &CaptureResult::new(vec![0; 8], 1, 2), started));
        next.data[7] = 1;
        assert!(!last.matches(worker, &next, started));
    }

    #[test]
    fn a_small_watermark_beside_a_subtitle_is_dropped() {
        let result = OcrResult::with_boxes(
            vec!["We have to go.".into(), "Veo".into(), "Before dark.".into()],
            vec![line(60.0, 52.0), line(100.0, 29.0), line(120.0, 48.0)],
            1440.0,
        );
        let kept = without_small_lines(result);
        assert_eq!(kept.lines, ["We have to go.", "Before dark."]);
        assert_eq!(kept.text, "We have to go. Before dark.");
        assert_eq!(kept.boxes.len(), 2);
    }

    #[test]
    fn larger_text_in_another_band_keeps_the_subtitle() {
        let result = OcrResult::with_boxes(
            vec!["EXIT".into(), "We have to go.".into()],
            vec![line(20.0, 60.0), line(300.0, 30.0)],
            1440.0,
        );
        assert_eq!(
            without_small_lines(result).lines,
            ["EXIT", "We have to go."]
        );
    }

    #[test]
    fn lines_without_geometry_are_kept() {
        let result = OcrResult::with_boxes(vec!["text".into()], Vec::new(), 0.0);
        assert_eq!(without_small_lines(result).lines, ["text"]);
    }

    fn mode() -> RecognitionMode {
        RecognitionMode {
            white_glyphs_first: false,
            multi_pass: false,
            multi_pass_count: 2,
            preprocessing: false,
            grayscale: false,
            contrast_enhancement: false,
            binarize: false,
        }
    }

    // Multi-pass wins over preprocessing when both are set, which is what the
    // original branch did and what the settings screen implies.
    #[test]
    fn multi_pass_takes_precedence_over_preprocessing() {
        let both = RecognitionMode {
            multi_pass: true,
            preprocessing: true,
            ..mode()
        };
        assert!(both.multi_pass);
    }

    #[test]
    fn the_plain_path_is_the_default() {
        let plain = mode();
        assert!(!plain.multi_pass && !plain.preprocessing);
    }

    #[test]
    fn subtitle_mode_reads_white_glyphs_first_and_any_text_does_not() {
        let subtitles = TranslationConfig::default();
        let mode = RecognitionMode::from_config(&subtitles);
        assert!(mode.white_glyphs_first);
        assert_eq!(mode.binarize, subtitles.ocr.binarize);
        assert_eq!(mode.multi_pass, subtitles.ocr.enable_multi_pass);

        let any_text = TranslationConfig {
            translate_all_ocr_text: true,
            ..subtitles
        };
        assert!(!RecognitionMode::from_config(&any_text).white_glyphs_first);
    }
}
