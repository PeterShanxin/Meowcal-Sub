use super::*;

fn line(x: f32, y: f32, width: f32, height: f32) -> LineBox {
    LineBox {
        x,
        y,
        width,
        height,
    }
}

const WATERMARK: LineBox = LineBox {
    x: 1200.0,
    y: 20.0,
    width: 180.0,
    height: 30.0,
};
const SUBTITLE: LineBox = LineBox {
    x: 400.0,
    y: 130.0,
    width: 640.0,
    height: 48.0,
};

fn read(lines: &[(&str, LineBox)]) -> OcrResult {
    OcrResult::with_boxes(
        lines.iter().map(|(text, _)| (*text).to_owned()).collect(),
        lines.iter().map(|(_, area)| *area).collect(),
        1440.0,
    )
}

/// Show `frame` every 250 ms for `ms` and return the last answer.
fn show(white: &mut WhiteText, frame: &OcrResult, from: Instant, ms: u64) -> bool {
    (0..=ms / 250)
        .map(|step| {
            white.may_be_subtitle(
                frame,
                Some("Latn"),
                from + Duration::from_millis(step * 250),
            )
        })
        .last()
        .unwrap()
}

#[test]
fn a_standing_watermark_stops_counting_as_the_subtitle() {
    let start = Instant::now();
    let watermark = read(&[("SkyView TV", WATERMARK)]);
    let mut white = WhiteText::default();
    assert!(show(&mut white, &watermark, start, 5_750));
    let at = |ms| start + Duration::from_millis(ms);
    assert!(!white.may_be_subtitle(&watermark, Some("Latn"), at(6_000)));
    // Lost over a bright scene for a while, and misread once.
    let misread = read(&[("SkyView TY", WATERMARK)]);
    assert!(!white.may_be_subtitle(&misread, Some("Latn"), at(20_000)));
}

#[test]
fn a_watermark_is_recognised_however_far_apart_the_reads_are() {
    let start = Instant::now();
    let watermark = read(&[("SkyView TV", WATERMARK)]);
    let mut white = WhiteText::default();
    let mut at = |seconds| {
        let now = start + Duration::from_secs(seconds);
        white.may_be_subtitle(&watermark, Some("Latn"), now)
    };
    assert!(at(0) && at(3));
    assert!(!at(6));
}

#[test]
fn a_white_subtitle_beside_a_standing_watermark_is_still_the_subtitle() {
    let start = Instant::now();
    let mut white = WhiteText::default();
    show(
        &mut white,
        &read(&[("SkyView TV", WATERMARK)]),
        start,
        10_000,
    );
    for (step, cue) in ["We have to leave.", "Where is the letter?"]
        .iter()
        .enumerate()
    {
        let frame = read(&[("SkyView TV", WATERMARK), (*cue, SUBTITLE)]);
        let from = start + Duration::from_millis(10_250 + step as u64 * 3_250);
        assert!(show(&mut white, &frame, from, 3_000), "{cue}");
    }
}

#[test]
fn a_short_line_said_again_and_again_stays_the_subtitle() {
    let start = Instant::now();
    let mut white = WhiteText::default();
    let cue = read(&[("Wait here.", SUBTITLE)]);
    for time in 0..6 {
        let from = start + Duration::from_secs(time * 5);
        assert!(show(&mut white, &cue, from, 2_000));
        let blank = OcrResult::empty();
        white.may_be_subtitle(&blank, Some("Latn"), from + Duration::from_millis(2_250));
    }
}

#[test]
fn the_same_words_elsewhere_are_another_line() {
    let start = Instant::now();
    let mut white = WhiteText::default();
    assert!(!show(
        &mut white,
        &read(&[("Wait here.", WATERMARK)]),
        start,
        8_000
    ));
    let moved = read(&[("Wait here.", SUBTITLE)]);
    assert!(white.may_be_subtitle(&moved, Some("Latn"), start + Duration::from_secs(9)));
}

#[test]
fn text_without_words_of_the_source_language_is_not_the_subtitle() {
    let now = Instant::now();
    let mut white = WhiteText::default();
    let mut ask = |text, script| white.may_be_subtitle(&read(&[(text, SUBTITLE)]), script, now);
    assert!(!ask("We have to leave.", Some("Hans")));
    assert!(ask("我们必须在天黑之前离开", Some("Hans")));
    assert!(ask("We have to go now.", None));
    assert!(!ask("12:45", None));
}

#[test]
fn a_read_without_geometry_counts_whenever_it_has_text() {
    let now = Instant::now();
    let mut white = WhiteText::default();
    let text = OcrResult::new(vec!["We have to leave.".to_owned()]);
    assert!(white.may_be_subtitle(&text, None, now));
    assert!(!white.may_be_subtitle(&OcrResult::empty(), None, now));
}

#[test]
fn a_coloured_line_joins_the_white_ones_and_white_text_is_kept_once() {
    let white = read(&[("SkyView TV", WATERMARK)]);
    let whole = read(&[
        ("SkyVlew W", line(1196.0, 18.0, 190.0, 34.0)),
        ("We have to leave.", SUBTITLE),
    ]);
    let both = with_other_lines(white, whole);
    assert_eq!(both.lines, ["SkyView TV", "We have to leave."]);
    assert_eq!(both.boxes, [WATERMARK, SUBTITLE]);
    assert_eq!(both.frame_width, 1440.0);
}

#[test]
fn pieces_of_a_white_line_beside_it_are_not_other_text() {
    let white = read(&[("SkyView", line(1200.0, 20.0, 110.0, 30.0))]);
    let whole = read(&[
        ("S", line(1180.0, 22.0, 14.0, 26.0)),
        ("TV", line(1320.0, 21.0, 60.0, 28.0)),
        ("We have to leave.", line(500.0, 18.0, 640.0, 48.0)),
        ("Before dark.", line(1100.0, 60.0, 300.0, 48.0)),
    ]);
    let both = with_other_lines(white, whole);
    let mut lines = both.lines;
    lines.sort();
    assert_eq!(lines, ["Before dark.", "SkyView", "We have to leave."]);
}

#[test]
fn a_white_line_read_again_at_another_height_is_not_other_text() {
    let kept = |line, others: &[(&str, LineBox)]| with_other_lines(read(&[line]), read(others));
    // Boxes Windows OCR gave one watermark over photographs.
    let both = kept(
        ("SkyView TV", line(1204.0, 3.0, 167.0, 33.0)),
        &[("kyVi e", line(1228.0, 29.0, 76.0, 28.0))],
    );
    assert_eq!(both.lines, ["SkyView TV"]);
    let both = kept(
        ("SkyView TV", line(1207.0, 29.0, 167.0, 28.0)),
        &[("SkyView TV", line(1211.0, 92.0, 167.0, 41.0))],
    );
    assert_eq!(both.lines, ["SkyView TV"]);
    // A coloured line may touch a short white one above it.
    let both = kept(
        ("Mei", line(600.0, 90.0, 80.0, 34.0)),
        &[("We have to leave.", line(400.0, 120.0, 640.0, 48.0))],
    );
    assert_eq!(both.lines, ["Mei", "We have to leave."]);
}

#[test]
fn a_coloured_line_above_white_text_reads_first() {
    let sign = line(300.0, 180.0, 400.0, 40.0);
    let both = with_other_lines(
        read(&[("Central Station", sign)]),
        read(&[("We have to leave.", line(400.0, 60.0, 640.0, 48.0))]),
    );
    assert_eq!(both.text, "We have to leave. Central Station");
}

#[test]
fn lines_in_one_row_read_left_to_right() {
    let both = with_other_lines(
        read(&[("SkyView TV", line(1200.0, 100.0, 130.0, 24.0))]),
        read(&[
            ("We have", line(400.0, 98.0, 240.0, 48.0)),
            ("to leave.", line(660.0, 92.0, 260.0, 48.0)),
        ]),
    );
    assert_eq!(both.text, "We have to leave. SkyView TV");
}
