use super::client::classify;
use super::prompt::answer_text;
use super::*;
use crate::names::{NameKind, SourceScript};
use serde_json::json;

fn config(provider: &str, base_url: &str, model: &str) -> NameCloudConfig {
    NameCloudConfig {
        enabled: true,
        provider: provider.into(),
        base_url: base_url.into(),
        model: model.into(),
    }
}

fn batch() -> DetectionBatch {
    DetectionBatch {
        source: SourceScript::Chinese,
        newest: vec!["克莱恩走进了廷根".into(), "他拿起青铜剑".into()],
        earlier: vec!["夜色很深".into()],
    }
}

#[test]
fn presets_resolve_to_their_endpoints() {
    let openai = config("openai", "", "").resolve().unwrap();
    assert_eq!(openai.url, "https://api.openai.com/v1/chat/completions");
    assert_eq!(openai.model, "gpt-6-luna");
    assert_eq!(openai.style, RequestStyle::OpenAi);

    let gemini = config("gemini", "https://example.com", "")
        .resolve()
        .unwrap();
    assert!(gemini
        .url
        .starts_with("https://generativelanguage.googleapis.com/"));
    assert_eq!(gemini.style, RequestStyle::Reasoning);

    let deepseek = config("deepseek", "", "deepseek-v4-pro").resolve().unwrap();
    assert_eq!(deepseek.url, "https://api.deepseek.com/chat/completions");
    assert_eq!(deepseek.model, "deepseek-v4-pro");
    assert_eq!(deepseek.style, RequestStyle::DeepSeek);

    let anthropic = config("anthropic", "", "").resolve().unwrap();
    assert_eq!(anthropic.url, "https://api.anthropic.com/v1/messages");
    assert_eq!(anthropic.model, "claude-haiku-5-5");
    assert_eq!(anthropic.style, RequestStyle::Anthropic);
}

#[test]
fn every_named_preset_has_a_default_model() {
    for preset in PRESETS.iter().filter(|p| p.id != "custom") {
        assert!(preset.base_url.starts_with("https://"), "{}", preset.id);
        assert!(
            preset.models.contains(&preset.default_model),
            "{}",
            preset.id
        );
    }
}

#[test]
fn custom_needs_an_allowed_address_and_a_model() {
    let ok = config("custom", "https://llm.example.com/v1/", "small").resolve();
    assert_eq!(
        ok.map(|e| e.url).as_deref(),
        Some("https://llm.example.com/v1/chat/completions")
    );
    assert!(config("custom", "https://llm.example.com/v1", "")
        .resolve()
        .is_none());
    assert!(config("custom", "http://llm.example.com/v1", "small")
        .resolve()
        .is_none());
}

#[test]
fn only_https_or_this_computer_is_allowed() {
    assert!(allowed_base_url("https://api.example.com/v1").is_some());
    assert!(allowed_base_url("http://localhost:11434/v1").is_some());
    assert!(allowed_base_url("http://127.0.0.1:8080").is_some());
    assert!(allowed_base_url("http://[::1]:8080").is_some());
    assert!(allowed_base_url("http://192.168.1.5:8080").is_none());
    assert!(allowed_base_url("http://localhost.example.com").is_none());
    assert!(allowed_base_url("https://user:pw@api.example.com").is_none());
    assert!(allowed_base_url("https://api.example.com/v1?key=1").is_none());
    assert!(allowed_base_url("https://api.example.com/v1#x").is_none());
    assert!(allowed_base_url("ftp://api.example.com").is_none());
    assert!(allowed_base_url("not a url").is_none());
}

#[test]
fn normalize_keeps_known_providers_and_trims() {
    let mut cfg = config("someone-else", "  https://a.example  ", "  m  ");
    cfg.normalize();
    assert_eq!(cfg.provider, "openai");
    assert_eq!(cfg.base_url, "https://a.example");
    assert_eq!(cfg.model, "m");
    let mut cfg = config("custom", &"x".repeat(500), "");
    cfg.normalize();
    assert_eq!(cfg.base_url.chars().count(), 300);
}

#[test]
fn settings_are_off_by_default_and_hold_no_key() {
    let cfg = NameCloudConfig::default();
    assert!(!cfg.enabled);
    let value = serde_json::to_value(&cfg).unwrap();
    let mut keys: Vec<_> = value.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, ["baseUrl", "enabled", "model", "provider"]);
}

#[test]
fn request_bodies_follow_the_provider_style() {
    let b = batch();
    let openai = request_body(&config("openai", "", "").resolve().unwrap(), &b);
    assert_eq!(openai["max_completion_tokens"], 300);
    assert_eq!(openai["reasoning_effort"], "none");
    assert_eq!(openai["store"], false);
    assert!(openai.get("max_tokens").is_none());

    let gemini = request_body(&config("gemini", "", "").resolve().unwrap(), &b);
    assert_eq!(gemini["max_tokens"], 2000);
    assert!(gemini.get("reasoning_effort").is_none());

    let deepseek = request_body(&config("deepseek", "", "").resolve().unwrap(), &b);
    assert_eq!(deepseek["max_tokens"], 300);
    assert_eq!(deepseek["thinking"]["type"], "disabled");

    let plain = request_body(
        &config("custom", "https://llm.example.com/v1", "small")
            .resolve()
            .unwrap(),
        &b,
    );
    assert_eq!(plain["max_tokens"], 300);
    assert_eq!(plain["temperature"], 0);
    assert!(plain.get("thinking").is_none());

    let system = openai["messages"][0]["content"].as_str().unwrap();
    assert!(system.contains("(Chinese to English)"));
    let user = openai["messages"][1]["content"].as_str().unwrap();
    assert_eq!(
        user,
        "Newest lines:\n克莱恩走进了廷根\n他拿起青铜剑\n\nEarlier lines for context:\n夜色很深"
    );
}

#[test]
fn anthropic_gets_a_messages_request_without_sampling_settings() {
    let body = request_body(&config("anthropic", "", "").resolve().unwrap(), &batch());
    assert_eq!(body["model"], "claude-haiku-5-5");
    assert_eq!(body["max_tokens"], 2000);
    assert_eq!(body["output_config"]["effort"], "low");
    assert!(body["system"]
        .as_str()
        .unwrap()
        .contains("(Chinese to English)"));
    let messages = body["messages"].as_array().unwrap();
    assert_eq!(messages.len(), 1);
    assert_eq!(messages[0]["role"], "user");
    for absent in [
        "temperature",
        "top_p",
        "top_k",
        "thinking",
        "max_completion_tokens",
    ] {
        assert!(body.get(absent).is_none(), "{absent}");
    }
}

#[test]
fn seen_covers_every_line_sent() {
    let seen = batch().seen();
    assert!(seen.contains("夜色很深"));
    assert!(seen.contains("青铜剑"));
}

#[test]
fn answers_are_read_as_kind_and_text() {
    let names = parse_names(
        "P|克莱恩\n- L | 廷根\n2. T|「青铜剑」\nX|nope\nP|克莱恩\nnone\njust text\nP|  ",
    );
    assert_eq!(
        names,
        vec![
            ("克莱恩".to_string(), NameKind::Person),
            ("廷根".to_string(), NameKind::Place),
            ("青铜剑".to_string(), NameKind::Thing),
        ]
    );
    assert!(parse_names("none").is_empty());
    let many: String = (0..40).map(|i| format!("P|name{i}\n")).collect();
    assert_eq!(parse_names(&many).len(), 20);
}

#[test]
fn the_answer_text_comes_from_the_first_choice() {
    let response = json!({"choices": [{"message": {"content": "P|克莱恩"}}]});
    assert_eq!(answer_text(&response).as_deref(), Some("P|克莱恩"));
    assert_eq!(answer_text(&json!({"choices": []})), None);
}

#[test]
fn a_messages_answer_is_read_from_its_text_blocks() {
    let response = json!({"content": [
        {"type": "thinking", "thinking": "", "signature": "x"},
        {"type": "text", "text": "P|克莱恩"},
        {"type": "text", "text": "L|廷根"},
    ]});
    assert_eq!(answer_text(&response).as_deref(), Some("P|克莱恩\nL|廷根"));
    let refused = json!({"stop_reason": "refusal", "content": []});
    assert_eq!(answer_text(&refused), None);
}

#[test]
fn refusals_cover_a_bad_key_or_model_on_every_provider() {
    assert_eq!(classify(401, ""), CloudError::Refused);
    assert_eq!(classify(404, "model_not_found"), CloudError::Refused);
    let gemini =
        r#"{"error": {"code": 400, "message": "API key not valid. Please pass a valid API key."}}"#;
    assert_eq!(classify(400, gemini), CloudError::Refused);
    assert_eq!(
        classify(400, "max_tokens too large"),
        CloudError::Failed("status 400".into())
    );
    assert_eq!(classify(429, ""), CloudError::Limited);
    assert_eq!(classify(529, ""), CloudError::Limited);
    assert_eq!(classify(500, ""), CloudError::Failed("status 500".into()));
}

#[test]
fn a_custom_key_belongs_to_one_origin() {
    assert_eq!(
        key_slot("openai", "https://ignored.example").as_deref(),
        Some("openai")
    );
    let a = key_slot("custom", "https://a.example.com/v1").unwrap();
    assert_eq!(a, "custom/https://a.example.com");
    assert_eq!(
        key_slot("custom", "https://a.example.com/other/").unwrap(),
        a
    );
    assert_ne!(key_slot("custom", "https://b.example.com/v1").unwrap(), a);
    assert_ne!(
        key_slot("custom", "https://a.example.com:8443/v1").unwrap(),
        a
    );
    assert!(key_slot("custom", "http://b.example.com/v1").is_none());
    assert!(key_slot("custom", "").is_none());
    assert!(key_slot("someone-else", "").is_none());

    let endpoint = config("custom", "https://b.example.com/v1", "small")
        .resolve()
        .unwrap();
    assert_eq!(endpoint.key_slot, "custom/https://b.example.com");
}
