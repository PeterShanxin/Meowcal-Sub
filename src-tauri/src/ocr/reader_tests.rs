use super::*;
use crate::language_catalog::Catalog;
use serde_json::json;

fn language_with(readers: serde_json::Value) -> Catalog {
    serde_json::from_value(json!({
        "version": 1,
        "packs": [{"id":"eslav","installed":true,"size":100}],
        "languages": [{"tag":"ru","englishName":"Russian","promptName":{"zh":"俄语","en":"Russian"},
            "script":"Cyrl","translation":true,"readers":readers}]
    }))
    .unwrap()
}

#[test]
fn chooses_in_order_and_records_the_first_failure() {
    // This fixture has a second admitted reader so fallback can be exercised
    // without claiming Windows Russian passed the language gate.
    let catalog = language_with(json!([
        {"kind":"pack","id":"eslav","evidence":"admitted"},
        {"kind":"windows","tag":"ru-RU","evidence":"admitted"}
    ]));
    let source = catalog.resolve("ru").unwrap();
    for (choice, engine) in [
        (ReaderChoice::Automatic, Engine::PpOcrV6),
        (ReaderChoice::Default, Engine::PpOcrV6),
        (ReaderChoice::Compatibility, Engine::Windows),
        (ReaderChoice::Custom, Engine::Windows),
        (ReaderChoice::Custom, Engine::PpOcrV6),
    ] {
        let mut config = TranslationConfig::default();
        config.ocr.engine = engine;
        config.ocr.choice = choice;
        for pack in [
            Ok(()),
            Err("packMissing"),
            Err("packCorrupt"),
            Err("initFailed"),
            Err("readerUnavailable"),
        ] {
            for windows in [Ok(()), Err("windowsLanguageMissing"), Err("initFailed")] {
                let mut attempts = Vec::new();
                let result = ReaderPlan::for_language(&config, source)
                    .try_open(None, |r| {
                        attempts.push(r.id());
                        match r {
                            SessionReader::Pack(_) => pack,
                            SessionReader::Windows(_) => windows,
                            _ => unreachable!(),
                        }
                    })
                    .map(|(_, s)| (s.reader, s.reason, s.choice_origin));
                let auto = matches!(choice, ReaderChoice::Default | ReaderChoice::Automatic);
                let origin = if choice == ReaderChoice::Default {
                    "default"
                } else {
                    "user"
                };
                let expected = if auto {
                    match (pack, windows) {
                        (Ok(()), _) => Ok(("pack:eslav".to_owned(), None, origin)),
                        (Err(code), Ok(())) => Ok(("windows:ru-RU".to_owned(), Some(code), origin)),
                        (Err(code), Err(_)) => Err(code),
                    }
                } else if engine == Engine::Windows {
                    windows.map(|()| ("windows:ru-RU".to_owned(), None, origin))
                } else {
                    Err("readerUnavailable")
                };
                assert_eq!(result, expected);
                assert_eq!(
                    attempts.len(),
                    if auto {
                        1 + usize::from(pack.is_err())
                    } else {
                        usize::from(engine == Engine::Windows)
                    }
                );
            }
        }
    }
}

#[test]
fn legacy_and_explicit_choices_on_shipping_languages() {
    let catalog = crate::language_catalog::fixture();
    for tag in ["ko", "zh-Hans", "zh-Hant", "ja", "en", "es", "fr", "de"] {
        for engine in [Engine::PpOcrV6, Engine::Windows] {
            for cpu in [false, true] {
                let config: TranslationConfig = serde_json::from_value(
                    json!({"ocr":{"engine":engine},"localEngine":{"cpuOnly":cpu}}),
                )
                .unwrap();
                let mut plan = ReaderPlan::for_language(&config, catalog.resolve(tag).unwrap());
                let (_, s) = plan.try_open(None, |_| Ok(())).unwrap();
                assert_eq!(s.choice_origin, "unknown");
                assert_eq!(
                    s.reader == "embedded",
                    engine == Engine::PpOcrV6 && tag != "ko"
                );
            }
        }
    }
    let mut config = TranslationConfig::default();
    config.ocr.choice = ReaderChoice::Custom;
    assert_eq!(
        ReaderPlan::for_language(&config, catalog.resolve("ko").unwrap())
            .try_open(None, |_| Ok(())),
        Err("readerUnavailable")
    );
    config.ocr.choice = ReaderChoice::Automatic;
    for tag in ["en", "zh-Hans"] {
        assert_eq!(
            ReaderPlan::for_language(&config, catalog.resolve(tag).unwrap()).try_open(None, |r| {
                match r {
                    SessionReader::Embedded => Err("initFailed"),
                    _ => Ok(()),
                }
            }),
            Err("initFailed")
        );
    }
}

#[test]
fn automatic_korean_uses_the_pack_then_falls_back_to_windows() {
    // The static reply lacks the runtime pack inventory that Core appends on Windows.
    let mut reply = meowcal_core::language_catalog::reply();
    reply["packs"] = json!([{"id":"korean","installed":true,"size":13418787}]);
    let catalog: Catalog = serde_json::from_value(reply).unwrap();
    let source = catalog.resolve("ko").unwrap();
    let mut config = TranslationConfig::default();
    config.ocr.choice = ReaderChoice::Automatic;
    for failure in [
        None,
        Some("packMissing"),
        Some("packCorrupt"),
        Some("initFailed"),
    ] {
        let mut attempts = vec![];
        let (_, status) = ReaderPlan::for_language(&config, source)
            .try_open(None, |reader| {
                attempts.push(reader.id());
                if let (SessionReader::Pack("korean"), Some(code)) = (reader, failure) {
                    return Err(code);
                }
                Ok(())
            })
            .unwrap();
        assert_eq!(status.reason, failure);
        if failure.is_some() {
            assert_eq!(attempts, ["pack:korean", "windows:ko-KR"]);
        } else {
            assert_eq!(attempts, ["pack:korean"]);
        }
    }
    config.ocr.choice = ReaderChoice::Unknown;
    config.local_engine.cpu_only = true;
    let (_, status) = ReaderPlan::for_language(&config, source)
        .try_open(None, |_| Ok(()))
        .unwrap();
    assert_eq!(status.reader, "windows:ko-KR");
}

#[test]
fn reinitialization_advances_from_the_active_reader_only() {
    let catalog = crate::language_catalog::fixture();
    let source = catalog.resolve("ja").unwrap();
    let mut config = TranslationConfig::default();
    for choice in [
        ReaderChoice::Automatic,
        ReaderChoice::Compatibility,
        ReaderChoice::Custom,
    ] {
        config.ocr.choice = choice;
        config.ocr.engine = if choice == ReaderChoice::Compatibility {
            Engine::Windows
        } else {
            Engine::PpOcrV6
        };
        let mut plan = ReaderPlan::for_language(&config, source);
        let (_, status) = plan.try_open(None, |_| Ok(())).unwrap();
        assert!(status.reason.is_none());
        let remaining = plan
            .try_open(Some("initFailed"), |_| Ok(()))
            .map(|(_, s)| (s.reader, s.reason));
        if choice == ReaderChoice::Automatic {
            assert_eq!(remaining, Ok(("windows:ja-JP".into(), Some("initFailed"))));
        } else {
            assert_eq!(remaining, Err("initFailed"));
        }
    }
}

#[test]
fn classifies_core_codes_at_open_and_on_worker_restart() {
    for (core, expected) in [
        ("OCR_LANGUAGE_UNAVAILABLE", Some("windowsLanguageMissing")),
        ("OCR_PACK_NOT_INSTALLED", Some("packMissing")),
        ("OCR_PACK_DAMAGED", Some("packCorrupt")),
        ("OCR_PACK_CLASS_MISMATCH", Some("packCorrupt")),
        ("OCR_INIT_FAILED", Some("initFailed")),
        ("OCR_UNSUPPORTED_PLATFORM", Some("readerUnavailable")),
        ("OCR_PACK_UNKNOWN", Some("readerUnavailable")),
        ("OCR_TIMEOUT", None),
        ("INVALID_IMAGE", None),
    ] {
        for error in [
            OcrError::InitError(format!("CORE_{core}: detail")),
            OcrError::RecognitionError(format!("CORE_{core}: detail")),
        ] {
            assert_eq!(reader_failure(&error), expected);
        }
    }
}

#[test]
fn older_settings_keep_their_reader_and_gain_pack_only_sources() {
    let catalog = language_with(json!([{"kind":"pack","id":"eslav","evidence":"admitted"}]));
    let mut config = TranslationConfig::default();
    config.ocr.choice = ReaderChoice::Unknown;
    config.ocr.engine = Engine::PpOcrV6;
    config.local_engine.cpu_only = true;
    let plan = ReaderPlan::for_language(&config, catalog.resolve("ru").unwrap());
    assert_eq!(plan.profile, Profile::Custom);
    assert_eq!(
        plan.candidates.iter().map(|r| r.id()).collect::<Vec<_>>(),
        ["pack:eslav"]
    );
}

#[test]
fn compatibility_without_cpu_only_reports_a_custom_profile_with_the_same_reader() {
    let catalog = crate::language_catalog::fixture();
    let source = catalog.resolve("ja").unwrap();
    let mut config = TranslationConfig::default();
    config.ocr.choice = ReaderChoice::Compatibility;
    config.ocr.engine = Engine::Windows;
    config.local_engine.cpu_only = true;
    let readers = |config: &TranslationConfig| {
        let mut plan = ReaderPlan::for_language(config, source);
        let profile = plan.profile;
        let (_, status) = plan.try_open(None, |_| Ok(())).unwrap();
        (profile, status.reader)
    };
    let compatible = readers(&config);
    config.local_engine.cpu_only = false;
    let relaxed = readers(&config);
    assert_eq!(compatible, (Profile::Compatibility, "windows:ja-JP".into()));
    assert_eq!(relaxed, (Profile::Custom, "windows:ja-JP".into()));
}
