use super::*;
use std::collections::HashSet;

/// Language codes from the HY-MT1.5 model card, at the revision in the catalog.
const MODEL_CARD_CODES: &[&str] = &[
    "zh", "en", "fr", "pt", "es", "ja", "tr", "ru", "ar", "ko", "th", "it", "de", "vi", "ms", "id",
    "tl", "hi", "zh-Hant", "pl", "cs", "nl", "km", "my", "fa", "gu", "ur", "te", "mr", "he", "bn",
    "ta", "uk", "bo", "kk", "mn", "ug", "yue",
];

fn catalog() -> &'static LanguageCatalog {
    LanguageCatalog::shipped()
}

#[test]
fn every_model_card_language_appears_exactly_once() {
    let catalog = catalog();
    assert_eq!(catalog.languages.len(), MODEL_CARD_CODES.len());
    let card: HashSet<&str> = MODEL_CARD_CODES.iter().copied().collect();
    let mapped: HashSet<&str> = catalog
        .languages
        .iter()
        .map(|language| language.model_code.as_deref().unwrap_or(&language.tag))
        .collect();
    assert_eq!(mapped, card);
    assert!(catalog
        .languages
        .iter()
        .all(|language| language.translation));
}

#[test]
fn filipino_uses_the_model_card_code() {
    let filipino = catalog().resolve("fil").unwrap();
    assert_eq!(filipino.model_code.as_deref(), Some("tl"));
    assert_eq!(filipino.prompt_name.en, "Filipino");
}

#[test]
fn stored_values_resolve_to_one_language() {
    for (stored, tag) in [
        ("zh-CN", "zh-Hans"),
        ("zh", "zh-Hans"),
        ("ZH-CN", "zh-Hans"),
        ("zh-TW", "zh-Hant"),
        ("zht", "zh-Hant"),
        ("en-US", "en"),
        ("ja-JP", "ja"),
        ("ko-KR", "ko"),
        ("es-ES", "es"),
        ("fr-FR", "fr"),
        ("de-DE", "de"),
    ] {
        assert_eq!(
            catalog().resolve(stored).map(|l| l.tag.as_str()),
            Some(tag),
            "{stored}"
        );
    }
    assert!(catalog().resolve("xx").is_none());
}

#[test]
fn traditional_chinese_has_its_own_prompt_names() {
    let traditional = catalog().resolve("zh-TW").unwrap();
    assert_eq!(traditional.prompt_name.zh, "繁体中文");
    assert_eq!(traditional.prompt_name.en, "Traditional Chinese");
    assert_eq!(catalog().resolve("zh-CN").unwrap().prompt_name.zh, "中文");
}

#[test]
fn readers_keep_shipping_choices_and_prefer_the_korean_pack() {
    let embedded = Reader::Embedded {
        id: "ppOcrV6".into(),
        evidence: Evidence::Shipping,
    };
    let windows = |tag: &str| Reader::Windows {
        tag: tag.into(),
        evidence: Evidence::Shipping,
    };
    for (stored, expected) in [
        ("zh-CN", vec![embedded.clone(), windows("zh-CN")]),
        ("zh-TW", vec![embedded.clone(), windows("zh-TW")]),
        ("ja-JP", vec![embedded.clone(), windows("ja-JP")]),
        ("en-US", vec![embedded.clone(), windows("en-US")]),
        ("es-ES", vec![embedded.clone(), windows("es-ES")]),
        ("fr-FR", vec![embedded.clone(), windows("fr-FR")]),
        ("de-DE", vec![embedded.clone(), windows("de-DE")]),
        (
            "ko-KR",
            vec![
                Reader::Pack {
                    id: "korean".into(),
                    evidence: Evidence::Admitted,
                },
                windows("ko-KR"),
            ],
        ),
    ] {
        assert_eq!(
            catalog().resolve(stored).unwrap().readers,
            expected,
            "{stored}"
        );
    }
    let sources = catalog()
        .languages
        .iter()
        .filter(|language| !language.readers.is_empty())
        .count();
    assert_eq!(sources, 22);
    for (id, tags) in [
        ("ppOcrV6", "cs fil id it ms nl pl pt"),
        ("cyrillic", "kk mn"),
        ("eslav", "ru uk"),
        ("ta", "ta"),
        ("th", "th"),
    ] {
        for tag in tags.split_whitespace() {
            let evidence = Evidence::Admitted;
            let reader = if id == "ppOcrV6" {
                Reader::Embedded {
                    id: id.into(),
                    evidence,
                }
            } else {
                Reader::Pack {
                    id: id.into(),
                    evidence,
                }
            };
            assert_eq!(catalog().resolve(tag).unwrap().readers, [reader], "{tag}");
        }
    }
}

#[test]
fn right_to_left_scripts_are_marked() {
    for language in &catalog().languages {
        let rtl = matches!(language.script.as_str(), "Arab" | "Hebr");
        assert_eq!(
            language.direction == Direction::Rtl,
            rtl,
            "{}",
            language.tag
        );
    }
}

#[test]
fn invalid_catalogs_are_rejected() {
    let base: Value = serde_json::from_str(SHIPPED_CATALOG).unwrap();
    let mut duplicate = base.clone();
    duplicate["languages"][1]["aliases"] = json!(["ZH-cn"]);
    assert!(parse(&duplicate.to_string()).is_err());

    let mut unknown_reader = base.clone();
    unknown_reader["languages"][0]["readers"][0]["id"] = json!("ppOcrV9");
    assert!(parse(&unknown_reader.to_string()).is_err());

    let mut unknown_field = base.clone();
    unknown_field["languages"][0]["extra"] = json!(true);
    assert!(parse(&unknown_field.to_string()).is_err());

    let mut schema = base;
    schema["schemaVersion"] = json!(2);
    assert!(parse(&schema.to_string()).is_err());
}

#[tokio::test]
async fn reply_fits_the_frame_limit() {
    let root = std::env::temp_dir().join("catalog/sub1/development/1.0.0/test");
    let reply = partition_reply(&root).await.unwrap();
    assert_eq!(reply["version"], 1);
    assert_eq!(reply["languages"].as_array().unwrap().len(), 38);
    assert!(reply.to_string().len() < crate::protocol::MAX_FRAME_BYTES / 8);
}
