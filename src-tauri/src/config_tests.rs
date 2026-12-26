use super::*;

#[test]
fn interface_language_defaults_without_changing_subtitle_languages() {
    use crate::ui_language::UiLanguage;
    let mut config: AppConfig =
        serde_json::from_str(r#"{"sourceLanguage":"ja-JP","targetLanguage":"en-US"}"#).unwrap();
    assert_eq!(config.ui_language, UiLanguage::System);
    config.ui_language = UiLanguage::SimplifiedChinese;
    config.normalize();
    let saved = serde_json::to_value(&config).unwrap();
    assert_eq!(saved["uiLanguage"], "zh-CN");
    let reloaded: AppConfig = serde_json::from_value(saved).unwrap();
    assert_eq!(reloaded.ui_language, UiLanguage::SimplifiedChinese);
    assert_eq!(reloaded.source_language, "ja-JP");
    assert_eq!(reloaded.target_language, "en-US");
    assert!(!reloaded.unmodelled.contains_key("uiLanguage"));
}

#[test]
fn interface_language_reads_supported_preferences_and_defaults_the_rest() {
    use crate::ui_language::UiLanguage;
    for (value, expected) in [
        ("system", UiLanguage::System),
        ("en", UiLanguage::English),
        ("zh-CN", UiLanguage::SimplifiedChinese),
        ("fr", UiLanguage::System),
    ] {
        let config: AppConfig =
            serde_json::from_value(serde_json::json!({"uiLanguage":value})).unwrap();
        assert_eq!(config.ui_language, expected);
    }
    for damaged in [serde_json::json!(null), serde_json::json!(7)] {
        let config = serde_json::json!({ "uiLanguage": damaged });
        assert!(serde_json::from_value::<AppConfig>(config).is_err());
    }
}

#[test]
fn test_default_config() {
    let config = AppConfig::default();
    assert_eq!(config.source_language, "en-US");
    assert_eq!(config.target_language, "zh-CN");
    // 250ms halves how long a new subtitle waits to be noticed; the loop now
    // paces to a deadline, so a slow frame does not stack an interval on top.
    assert_eq!(config.capture_interval_ms, 250);
}

// The frontend shipped its own copy of this default and posted it back over the
// stored settings, so every save reinstated 500ms and no UI could correct it.
#[test]
fn normalize_clears_the_stale_frontend_capture_interval() {
    let mut config = AppConfig {
        capture_interval_ms: 500,
        ..AppConfig::default()
    };

    config.normalize();

    assert_eq!(config.capture_interval_ms, 250);
}

// The migration targets one known bad value, not the whole setting.
#[test]
fn normalize_leaves_other_capture_intervals_alone() {
    let mut config = AppConfig {
        capture_interval_ms: 750,
        ..AppConfig::default()
    };

    config.normalize();

    assert_eq!(config.capture_interval_ms, 750);
}

#[test]
fn test_capture_region_valid() {
    let region = CaptureRegion::new(0, 0, 100, 50);
    assert!(region.is_valid());
    assert_eq!(region.area(), 5000);
}

#[test]
fn test_capture_region_invalid() {
    let region = CaptureRegion::new(0, 0, 0, 50);
    assert!(!region.is_valid());
}

#[test]
fn test_translation_config_defaults() {
    let config = TranslationConfig::default();
    assert!(config.enable_local_engine);
    assert!(!config.allow_mock_fallback);
    assert!(config.keep_names);
    assert!(!config.name_cloud.enabled);
    assert_eq!(config.name_cloud.provider, "openai");
    assert_eq!(config.prompt_max_source_chars, 300);
    assert_eq!(config.prompt_max_context_chars, 600);
    assert_eq!(config.context_reset_gap_ms, 6_000);
}

// "Keep names consistent" was forced off while it was rebuilt, and that off
// value was saved under the old keys. The name table uses a new key, so
// settings from those releases start with it on.
#[test]
fn the_old_forced_off_switch_does_not_carry_over() {
    let json = r#"{
        "enableLocalEngine": true,
        "enableContextAware": false,
        "contextLevel": "off",
        "contextBufferSize": 12,
        "localEngine": {}
    }"#;
    let mut config: TranslationConfig = serde_json::from_str(json).unwrap();
    config.normalize();
    assert!(config.keep_names);
    let saved = serde_json::to_string(&config).unwrap();
    assert!(!saved.contains("enableContextAware"));
    assert!(!saved.contains("contextBufferSize"));
}

#[test]
fn a_saved_off_switch_stays_off() {
    let config: TranslationConfig =
        serde_json::from_str(r#"{"keepNames": false, "localEngine": {}}"#).unwrap();
    assert!(!config.keep_names);
}

// The key is never part of the settings file.
#[test]
fn name_cloud_settings_hold_no_key() {
    let mut config = TranslationConfig::default();
    config.name_cloud.enabled = true;
    let json = serde_json::to_value(&config).unwrap();
    let cloud = json["nameCloud"].as_object().unwrap();
    let mut keys: Vec<&str> = cloud.keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(keys, ["baseUrl", "enabled", "model", "provider"]);
}

#[test]
fn test_translation_config_serialization() {
    let config = TranslationConfig::default();
    let json = serde_json::to_string(&config).unwrap();
    assert!(json.contains(r#""keepNames":true"#));
    // The product contract writes the generic engine keys, not the legacy
    // Foundry spellings.
    assert!(json.contains(r#""enableLocalEngine":true"#));
    assert!(json.contains(r#""localEngine""#));
    assert!(!json.contains("Foundry"));

    let deserialized: TranslationConfig = serde_json::from_str(&json).unwrap();
    assert_eq!(deserialized.keep_names, config.keep_names);
    assert_eq!(deserialized.name_cloud, config.name_cloud);
    assert!(deserialized.enable_local_engine);
}

#[test]
fn test_translation_config_missing_field_uses_default() {
    let json = r#"{
        "enableLocalEngine": true,
        "allowMockFallback": true,
        "localEngine": {}
    }"#;
    let config: TranslationConfig = serde_json::from_str(json).unwrap();
    assert!(config.keep_names);
}

// Persisted settings from releases before the naming cleanup still parse: the
// old Foundry-spelled keys are accepted on read as aliases and mapped onto the
// same fields, so no user setting is lost and nothing lands in `unmodelled`.
#[test]
fn test_legacy_foundry_config_keys_deserialize_as_the_engine_contract() {
    let json = r#"{
        "enableFoundryLocal": true,
        "allowMockFallback": false,
        "foundryLocal": { "model": "HY-MT1.5-1.8B-Q4_K_M", "timeoutMs": 30000 }
    }"#;
    let config: TranslationConfig = serde_json::from_str(json).unwrap();
    assert!(config.enable_local_engine);
    assert_eq!(
        config.local_engine.model.as_deref(),
        Some("HY-MT1.5-1.8B-Q4_K_M")
    );

    // A round trip writes the new keys and drops the legacy spellings.
    let rewritten = serde_json::to_string(&config).unwrap();
    assert!(rewritten.contains(r#""enableLocalEngine":true"#));
    assert!(rewritten.contains(r#""localEngine""#));
    assert!(!rewritten.contains("enableFoundryLocal"));
    assert!(!rewritten.contains("foundryLocal"));
}

#[test]
fn test_legacy_backend_choices_migrate_to_curated_engine() {
    let mut config = TranslationConfig {
        enable_local_engine: false,
        allow_mock_fallback: true,
        ..TranslationConfig::default()
    };

    config.normalize();

    assert!(config.enable_local_engine);
    assert!(!config.allow_mock_fallback);
}

// A settings file written before this setting existed - which is every file
// upgraded from an earlier release - has to keep the subtitle-aware behavior it
// was configured for, not silently start translating everything on screen.
#[test]
fn a_settings_file_without_the_setting_keeps_the_subtitle_gate() {
    let json = r#"{
        "enableLocalEngine": true,
        "keepNames": false,
        "localEngine": { "model": "HY-MT1.5-1.8B-Q4_K_M", "timeoutMs": 30000 },
        "ocr": { "validationStrictness": "moderate" }
    }"#;

    let config: TranslationConfig = serde_json::from_str(json).unwrap();

    assert!(!config.translate_all_ocr_text);
    assert!(!config.local_engine.cpu_only);
    assert!(!config.keep_names);
    assert_eq!(
        config.ocr.validation_strictness,
        ValidationStrictness::Moderate
    );
}

#[test]
fn translate_all_ocr_text_defaults_off_and_survives_a_round_trip() {
    assert!(!TranslationConfig::default().translate_all_ocr_text);

    let enabled = TranslationConfig {
        translate_all_ocr_text: true,
        ..TranslationConfig::default()
    };
    let json = serde_json::to_string(&enabled).unwrap();
    assert!(json.contains(r#""translateAllOcrText":true"#));

    let mut reloaded: AppConfig = serde_json::from_str(
        &serde_json::to_string(&AppConfig {
            translation: enabled,
            ..AppConfig::default()
        })
        .unwrap(),
    )
    .unwrap();
    // Normalization runs on every load; it must not undo the viewer's choice.
    reloaded.normalize();

    assert!(reloaded.translation.translate_all_ocr_text);
    // The key is modelled, so it never falls through to the carry-through map.
    assert!(!reloaded.unmodelled.contains_key("translateAllOcrText"));
}

// Every settings file from before the engine choice reads as the new default.
#[test]
fn ocr_engine_defaults_to_pp_ocr_and_survives_a_round_trip() {
    use meowcal_core::ocr::Engine;
    let old: TranslationConfig =
        serde_json::from_str(r#"{ "ocr": { "validationStrictness": "moderate" } }"#).unwrap();
    assert_eq!(old.ocr.engine, Engine::PpOcrV6);

    let mut windows = TranslationConfig::default();
    windows.ocr.engine = Engine::Windows;
    let json = serde_json::to_string(&windows).unwrap();
    assert!(json.contains(r#""engine":"windows""#));
    let reloaded: TranslationConfig = serde_json::from_str(&json).unwrap();
    assert_eq!(reloaded.ocr.engine, Engine::Windows);
}

#[test]
fn existing_settings_default_to_basic_logging() {
    let config: AppConfig = serde_json::from_str(r#"{"sourceLanguage":"ja-JP"}"#).unwrap();
    assert_eq!(
        config.logging.level,
        crate::logging_settings::LogLevel::Basic
    );
    assert_eq!(config.source_language, "ja-JP");
    let future: AppConfig = serde_json::from_str(r#"{"logging":{"level":"future"}}"#).unwrap();
    assert_eq!(
        future.logging.level,
        crate::logging_settings::LogLevel::Basic
    );
}
