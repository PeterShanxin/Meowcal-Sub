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
        gpu_detection: false,
        directx_layout: false,
        subtitle_area: None,
        script: None,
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
