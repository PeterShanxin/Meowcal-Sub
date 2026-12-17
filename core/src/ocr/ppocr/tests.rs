use super::*;
use std::sync::OnceLock;

#[path = "../../../examples/ocr_pack_spike/measure.rs"]
mod pack_spike;

/// Loading the models takes a moment; share one engine across tests.
pub(super) fn engine() -> &'static PpOcr {
    static ENGINE: OnceLock<PpOcr> = OnceLock::new();
    ENGINE.get_or_init(|| PpOcr::new().unwrap())
}

/// Decode an RGB(A) PNG fixture into BGRA.
fn fixture(png_bytes: &[u8]) -> (Vec<u8>, u32, u32) {
    let mut reader = png::Decoder::new(std::io::Cursor::new(png_bytes))
        .read_info()
        .unwrap();
    let mut buffer = vec![0; reader.output_buffer_size().unwrap()];
    let info = reader.next_frame(&mut buffer).unwrap();
    let channels = info.color_type.samples();
    let bgra = buffer[..info.buffer_size()]
        .chunks_exact(channels)
        .flat_map(|pixel| [pixel[2], pixel[1], pixel[0], 255])
        .collect();
    (bgra, info.width, info.height)
}

fn read(png_bytes: &[u8]) -> NativeResult {
    let (bgra, width, height) = fixture(png_bytes);
    engine().recognize_bgra(&bgra, width, height).unwrap()
}

#[test]
#[ignore = "set MEOWCAL_ARABIC_PACK_PARTITION to a partition with the Arabic pack installed"]
fn arabic_pack_reads_two_rows_from_three_fragments() {
    let root = std::env::var_os("MEOWCAL_ARABIC_PACK_PARTITION").unwrap();
    let mut engine = PpOcr::new().unwrap();
    engine.limit_threads(Some(2));
    engine
        .select_pack(Some(std::path::Path::new(&root)), Some("arabic"))
        .unwrap();
    let (pixels, w, h) = fixture(include_bytes!(
        "../../../tests/fixtures/ocr/subtitle-ar.png"
    ));
    let result = engine.recognize_bgra(&pixels, w, h).unwrap();
    assert_eq!(result.lines, ["عاد سامر", "هل رأيت قمرين؟"]);
    assert_eq!(result.text, "عاد سامر\nهل رأيت قمرين؟");
    assert_eq!(result.boxes.len(), 2);
    assert!(result.boxes[0].y + result.boxes[0].height < result.boxes[1].y);
    let scores = result.line_confidence.unwrap();
    assert_eq!(scores.len(), 2);
    assert!(scores.iter().all(Option::is_some));
}

#[test]
fn embedded_models_are_the_reviewed_files() {
    let digest = |bytes: &[u8]| {
        crate::sha256::encode_hex(&crate::sha256::digest_reader(&mut &bytes[..]).unwrap())
    };
    assert_eq!(
        digest(DETECTOR),
        "090f04abcd9d9a7498bc4ebf677e4cb9bdce1fe4197ddb7e529f1ef44e1ff94f"
    );
    assert_eq!(
        digest(RECOGNIZER),
        "6f327246b50388f3c176ae304bd95767ea6dc0c9ae92153ef8cbe210b3c14884"
    );
    // Blank, dictionary, space: the recognizer's class count.
    assert_eq!(engine().charset.len() + 1, 18710);
}

#[test]
fn reads_a_chinese_subtitle_line() {
    let result = read(include_bytes!(
        "../../../tests/fixtures/ocr/subtitle-zh.png"
    ));
    assert_eq!(result.lines, ["谢谢你一直陪在我身边"]);
    assert_eq!(result.text, "谢谢你一直陪在我身边");
    assert_eq!(result.frame_width, 720.0);
}

#[test]
fn reads_an_english_subtitle_line_inside_the_frame() {
    let result = read(include_bytes!(
        "../../../tests/fixtures/ocr/subtitle-en.png"
    ));
    assert_eq!(result.lines, ["Don't worry, everything will be fine."]);
    let line = result.boxes[0];
    assert!(line.x > 40.0 && line.x + line.width < 680.0, "{line:?}");
    assert!(line.y >= 0.0 && line.y + line.height <= 72.0, "{line:?}");
    assert!(line.height > 20.0, "{line:?}");
}

#[test]
fn a_blank_frame_reads_nothing() {
    let result = engine()
        .recognize_bgra(&vec![40; 200 * 60 * 4], 200, 60)
        .unwrap();
    assert!(result.lines.is_empty() && result.boxes.is_empty());
}

#[test]
fn frames_must_match_their_dimensions() {
    assert!(matches!(
        engine().recognize_bgra(&[0; 12], 2, 2),
        Err(OcrError::Frame(_))
    ));
}

#[test]
fn oversized_and_tiny_images_are_brought_into_bounds() {
    let image = |width, height| Bgr {
        width,
        height,
        data: vec![0; width * height * 3],
    };
    let large = within_bounds(image(4000, 500));
    // Python rounds 2000 / 32 = 62.5 to 62.
    assert_eq!((large.width, large.height), (1984, 256));
    let small = within_bounds(image(300, 10));
    assert_eq!((small.width, small.height), (896, 32));
}

#[test]
fn an_in_bounds_strip_keeps_the_same_pixel_buffer() {
    let bytes: Vec<_> = (0..=255).cycle().take(960 * 156 * 4).collect();
    let strip = Bgr::from_bgra(&bytes, 960, 156);
    let pixels = strip.data.as_ptr();
    let bounded = within_bounds(strip);
    assert_eq!((bounded.width, bounded.height), (960, 156));
    assert_eq!(bounded.data.as_ptr(), pixels);
}

#[test]
fn observes_raw_confidence_and_ignores_invalid_scores() {
    let score = super::observe_confidence(0.72, 0.95).unwrap();
    assert_eq!((score.detection, score.recognition), (0.72, 0.95));
    assert!(super::observe_confidence(f32::NAN, 0.95).is_none());
    assert!(super::observe_confidence(0.95, f32::INFINITY).is_none());
}

#[test]
fn line_confidence_is_aligned_with_ocr_output() {
    let result = read(include_bytes!(
        "../../../tests/fixtures/ocr/subtitle-en.png"
    ));
    let scores = result.line_confidence.unwrap();
    assert!(!scores.is_empty());
    assert_eq!(scores.len(), result.lines.len());
    assert_eq!(scores.len(), result.boxes.len());
    assert!(scores.into_iter().all(|score| score.is_some()));
}
