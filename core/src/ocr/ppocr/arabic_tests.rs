use super::*;

fn read_row(visual: &str) -> String {
    let (_, (text, _)) = logical_rows(std::iter::once(fragment(0, 0, 20, visual, 1.0)))
        .pop()
        .unwrap();
    text
}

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
        assert_eq!(read_row(visual), logical);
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
        assert_eq!(read_row(visual), logical);
    }
}

#[test]
fn number_symbols_follow_their_digits_in_rtl_text() {
    for number in [
        "50%", "٥٠٪", "۵۰٪", "3‰", "$1,250", "20€", "£7", "¥500", "#42", "27°", "+5", "±5", "3+4",
        "3-4", "10%‰",
    ] {
        assert_eq!(read_row(&format!("{number} ىلع")), format!("على {number}"));
    }
    for (visual, logical) in [
        ("5- ىلع", "على -5"),
        ("-5 ىلع", "على -5"),
        ("1,250.50− ىلع", "على −1,250.50"),
        ("Luma $5 ىلع", "على Luma $5"),
        ("Luma 5- ىلع", "على Luma -5"),
        ("Luma 5-Pro ىلع", "على Luma 5-Pro"),
        ("20% 50% ىلع", "على 50% 20%"),
        ("% 50 ىلع", "على 50 %"),
    ] {
        assert_eq!(read_row(visual), logical);
    }
}

#[test]
fn rows_without_rtl_letters_keep_visual_order() {
    for visual in [
        "Hello.", "OK!", "Luma 27.", "- Hello", "(12.5%)", "٥٠٪", "5-", "…?!",
    ] {
        assert_eq!(read_row(visual), visual);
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
        assert_eq!(read_row(visual), logical);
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
fn detached_sentence_punctuation_attaches_in_the_row_direction() {
    for mark in ["?", ",", ":", ";", "…"] {
        for (pieces, expected) in [
            (["دعب", mark, "لاق"], format!("قال{mark} بعد")),
            (["Hello", mark, "Luma"], format!("Hello{mark} Luma")),
        ] {
            let rows = logical_rows(
                pieces
                    .into_iter()
                    .enumerate()
                    .map(|(i, text)| fragment(i as i32 * 60, 10, 20, text, 1.0)),
            );
            assert_eq!(rows[0].1 .0, expected);
        }
    }
}

#[test]
fn raised_quotes_and_a_baseline_period_stay_on_the_word_row() {
    let rows = logical_rows(
        [
            fragment(0, 32, 8, ".", 1.0),
            fragment(60, 0, 8, "\"", 1.0),
            fragment(120, 0, 40, "رون", 1.0),
            fragment(180, 0, 8, "\"", 1.0),
            fragment(240, 0, 40, "لاق", 1.0),
            fragment(240, 70, 40, "انه", 1.0),
        ]
        .into_iter(),
    );
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0].1 .0, "قال \"نور\".");
    assert_eq!(rows[1].1 .0, "هنا");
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
    assert_eq!(read_row("!﷼ 27"), "27 ریال!");
    assert_eq!(read_row("ﭺﭙ"), "پچ");
    assert_eq!(read_row("ﻻ"), "لا");
    assert_eq!(read_row("!ﷲ"), "الله!");
    assert_eq!(read_row("ﬁ Luma²"), "ﬁ Luma²");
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
