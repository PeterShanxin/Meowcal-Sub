use super::*;
use crate::translation_eligibility::Eligibility;

#[test]
fn catalog_scripts_accept_native_letters_and_reject_foreign_sentences() {
    let examples = [
        ("en", "The door is open."),
        ("zh", "門已經打開了。"),
        ("ja", "あそこにいます。"),
        ("ko", "문이 열렸어요."),
        ("id", "Pintunya terbuka."),
        ("mn", "Хаалга нээлттэй."),
        ("ar", "الباب مفتوح."),
        ("he", "הדלת פתוחה."),
        ("th", "ประตูเปิดอยู่"),
        ("hi", "दरवाज़ा खुला है।"),
        ("bn", "দরজা খোলা।"),
        ("gu", "દરવાજો ખુલ્લો છે."),
        ("ta", "கதவு திறந்துள்ளது."),
        ("te", "తలుపు తెరిచి ఉంది."),
        ("km", "ទ្វារបើកហើយ។"),
        ("my", "တံခါးပွင့်နေတယ်။"),
        ("bo", "སྒོ་ཕྱེ་འདུག"),
    ];
    for (tag, right) in examples {
        let wrong = if tag == "id" || tag == "en" {
            "Здесь тихо."
        } else {
            "The door is open."
        };
        assert!(
            validate_translation_output(
                "The door is open.",
                right,
                "en",
                tag,
                Eligibility::SubtitleLike
            )
            .is_ok(),
            "{tag}"
        );
        assert_eq!(
            validate_translation_output(
                "The door is open.",
                wrong,
                "en",
                tag,
                Eligibility::SubtitleLike
            ),
            Err(TranslationOutputRejection::WrongLanguage),
            "{tag}"
        );
    }
    assert!(validate_translation_output(
        "A mountain.",
        "富士山",
        "en",
        "ja",
        Eligibility::SubtitleLike
    )
    .is_ok());
    assert!(validate_translation_output(
        "A mountain.",
        "おやすみなさい",
        "en",
        "zh",
        Eligibility::SubtitleLike
    )
    .is_err());
}

#[test]
fn script_specific_length_limits_reject_the_next_character() {
    let catalog = crate::language_catalog::fixture();
    for (tag, source, cue, limit) in [
        ("en", "zh", "春天到了。", 64),
        ("fr", "zh", "春天到了。", 32),
        ("id", "zh", "春天已经来到这里", 64),
        ("ar", "zh", "春天已经来到这里", 64),
        ("gu", "zh", "春天已经来到这里", 96),
        ("hi", "en", "The door opens.", 90),
        ("ja", "en", "The door opens.", 60),
    ] {
        let target = catalog.resolve(tag).unwrap();
        assert!(length_ok(
            source,
            cue,
            target,
            limit,
            Eligibility::SubtitleLike
        ));
        assert!(!length_ok(
            source,
            cue,
            target,
            limit + 1,
            Eligibility::SubtitleLike
        ));
    }
}

#[test]
fn latin_brands_names_and_acronyms_inside_a_translation_are_kept() {
    let kept = [
        ("Let's go to Starbucks.", "اذهب إلى Starbucks", "ar"),
        ("Go to Starbucks.", "ไป Starbucks", "th"),
        ("GPU and CPU", "GPU और CPU", "hi"),
        ("Open YouTube now.", "Откройте YouTube сейчас.", "ru"),
        ("I bought an iPhone 15.", "קניתי iPhone 15.", "he"),
        ("Buy an iPhone 15 today.", "iPhone 15", "th"),
        ("McDonald's is closed.", "McDonald's", "hi"),
        ("李小龙来了。", "Llegó Bruce Lee 李小龙.", "es"),
    ];
    for (source, translated, tag) in kept {
        assert!(
            validate_translation_output(source, translated, "en", tag, Eligibility::SubtitleLike)
                .is_ok(),
            "{tag}: {translated}"
        );
    }
}

#[test]
fn copied_sentences_and_a_third_script_are_still_the_wrong_language() {
    let wrong = [
        // The English cue copied back instead of translated.
        ("The door is open now.", "The door is open now.", "ar"),
        // Wrong script for the target, with or without a Latin name in it.
        ("Open YouTube now.", "YouTube ကိုဖွင့်ပါ", "mn"),
        ("我们走吧。", "我们走吧。", "th"),
        ("Hello there", "Hello there", "ar"),
        // A short phrase copied back without its punctuation is not a kept name.
        ("Hello there.", "Hello there", "zh"),
        ("Please open the door.", "open the door", "zh"),
        ("Please open the door.", "open the door", "ar"),
        // A third script outweighs a stray target letter.
        ("We are leaving.", "我们现在就走吧 ok", "es"),
    ];
    for (source, translated, tag) in wrong {
        assert_eq!(
            validate_translation_output(source, translated, "en", tag, Eligibility::SubtitleLike),
            Err(TranslationOutputRejection::WrongLanguage),
            "{tag}: {translated}"
        );
    }
}
