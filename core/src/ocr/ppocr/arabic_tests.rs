use super::*;

#[test]
fn sentence_punctuation_quotes_and_mirrored_brackets() {
    for (visual, logical) in [
        ("؟(ىليل) نيأ ،رون اي", "يا نور، أين (ليلى)؟"),
        ("!«رون» لاق", "قال «نور»!"),
        (".”رون“ لاق", "قال “نور”."),
        ("!\"رون\" لاق", "قال \"نور\"!"),
        ("!انه (Luma) لاق", "قال (Luma) هنا!"),
        ("نآلا Luma (Pro) انه", "هنا Luma (Pro) الآن"),
        ("نآلا Luma (27) انه", "هنا Luma (27) الآن"),
        ("(42 27) ىلع", "على (27 42)"),
        ("27 (Luma) لاق", "قال (Luma) 27"),
        ("Luma\" 27\" لاق", "قال \"Luma\" 27"),
        (".٢٧ \"Luma Pro\" لاق", "قال \"Luma Pro\" ٢٧."),
    ] {
        assert_eq!(logical_text(visual), logical);
    }
}

#[test]
fn digit_runs_brands_and_accents_keep_their_internal_order() {
    for (visual, logical) in [
        (".27 مقرو 2024 ماع", "عام 2024 ورقم 27."),
        ("!۲۰۲۴ و ١٢٫٣ يف", "في ١٢٫٣ و ۲۰۲۴!"),
        ("42 27 ىلع", "على 27 42"),
        (".انه Luma Pro 27 برع", "عرب Luma Pro 27 هنا."),
        ("؟Luma تيأر له", "هل رأيت Luma؟"),
        ("لّتلا ىلَع رٌمقِ", "قِمرٌ علَى التلّ"),
    ] {
        assert_eq!(logical_text(visual), logical);
    }
}

#[test]
fn persian_urdu_and_uyghur_letters_are_preserved() {
    for (visual, logical) in [
        (
            ".دید ار هلاژ لگ همشچ رانک یرپ",
            "پری کنار چشمه گل ژاله را دید.",
        ),
        (
            "۔یھت یڑکل یھڑیٹ ںیم ےبڈ ےٹوٹ ۓل ےک یرپ",
            "پری کے لۓ ٹوٹے ڈبے میں ٹیڑھی لکڑی تھی۔",
        ),
        (".ىتچۇئ شۇق نۈگۈب", "بۈگۈن قۇش ئۇچتى."),
    ] {
        assert_eq!(logical_text(visual), logical);
    }
}

fn fragment(x: i32, y: i32, height: i32, text: &str, score: f32) -> Reading {
    (
        TextBox {
            x0: x,
            y0: y,
            x1: x + 40,
            y1: y + height,
            confidence: 0.9,
        },
        (text.to_owned(), score),
    )
}

#[test]
fn joins_rows_top_to_bottom_and_fragments_right_to_left() {
    let mut upper_left = fragment(20, 9, 20, "رماس", 0.7);
    upper_left.0.confidence = 0.6;
    let rows = logical_rows(
        [
            fragment(100, 54, 14, "رون", 0.8),
            fragment(100, 6, 19, "داع", 0.9),
            fragment(10, 55, 16, "انه", 0.95),
            upper_left,
        ]
        .into_iter(),
    );
    assert_eq!(rows.len(), 2);
    let (b, (text, score)) = &rows[0];
    assert_eq!(
        (text.as_str(), *score, b.confidence),
        ("عاد سامر", 0.7, 0.6)
    );
    assert_eq!((b.x0, b.y0, b.x1, b.y1), (20, 6, 140, 29));
    let (_, (text, _)) = &rows[1];
    assert_eq!(text, "نور هنا");
}

#[test]
fn a_latin_phrase_and_detached_punctuation_can_cross_box_boundaries() {
    for (pieces, expected) in [
        (["؟", "Luma", "Pro", "تيأر", "له"], "هل رأيت Luma Pro؟"),
        (["!", "\"", "رون", "\"", "لاق"], "قال \"نور\"!"),
        ([".", "”", "رون", "“", "لاق"], "قال “نور”."),
    ] {
        let rows = logical_rows(
            pieces
                .into_iter()
                .enumerate()
                .map(|(i, text)| fragment(i as i32 * 60, 10, 20, text, 1.0)),
        );
        let (_, (text, _)) = &rows[0];
        assert_eq!(text, expected);
    }
}

#[test]
fn half_height_overlap_joins_touching_rows_stay_separate() {
    let rows = logical_rows(
        [
            fragment(0, 0, 20, "رماس", 0.8),
            fragment(60, 10, 20, "داع", f32::NAN),
            fragment(60, 20, 20, "رون", 1.0),
        ]
        .into_iter(),
    );
    assert_eq!(rows.len(), 2);
    let (_, (top, score)) = &rows[0];
    assert_eq!(top, "عاد سامر");
    assert!(score.is_nan());
}

#[test]
fn presentation_forms_expand_in_logical_order_only() {
    // The rial sign is one visual glyph but expands to four logical letters.
    assert_eq!(logical_text("!﷼ 27"), "27 ریال!");
    assert_eq!(logical_text("ﭺﭙ"), "پچ");
    assert_eq!(logical_text("ﻻ"), "لا");
    assert_eq!(logical_text("!ﷲ"), "الله!");
    assert_eq!(logical_text("ﬁ Luma²"), "ﬁ Luma²");
}

#[test]
fn joins_only_the_spaces_at_an_internal_box_boundary() {
    for (left, right, expected) in [
        ("رماس  ", "  داع", "عاد سامر"),
        ("رماس", "  داع", "عاد سامر"),
        ("رماس  ون  ", "داع", "عاد نو  سامر"),
        ("۔", "یلچ اوہ", "ہوا چلی۔"),
        ("؛", "لاق", "قال؛"),
    ] {
        let rows = logical_rows(
            [
                fragment(0, 5, 20, left, 1.0),
                fragment(80, 5, 20, right, 1.0),
            ]
            .into_iter(),
        );
        let (_, (text, _)) = &rows[0];
        assert_eq!(text, expected);
    }
}
