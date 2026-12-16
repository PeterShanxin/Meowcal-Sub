use super::*;

pub(super) fn test_prompt(
    source: &str,
    from: Option<&str>,
    to: &str,
    context: Option<&str>,
    options: PromptRouterOptions,
) -> Option<BuiltPrompt> {
    build_prompt(
        language_catalog::fixture(),
        source,
        from,
        to,
        context,
        options,
    )
    .unwrap()
}

fn options(retry_wrong_language: bool) -> PromptRouterOptions {
    PromptRouterOptions {
        enable_context: false,
        retry_wrong_language,
        max_context_chars: 600,
        max_source_chars: 200,
    }
}

#[test]
fn traditional_chinese_targets_name_traditional_characters() {
    for (source, src_lang) in [("こんにちは", "ja-JP"), ("Hello", "en-US")] {
        for target in ["zh-TW", "zh-Hant", "zh-Hant-TW", "zh-HK"] {
            let built = test_prompt(source, Some(src_lang), target, None, options(false)).unwrap();
            assert_eq!(built.template_language, PromptTemplateLanguage::Chinese);
            assert!(
                built.prompt.starts_with("将以下文本翻译为繁体中文"),
                "{src_lang} -> {target}: {}",
                built.prompt
            );
        }
    }
}

#[test]
fn simplified_chinese_targets_keep_the_chinese_label() {
    for target in ["zh-CN", "zh", "zh-Hans", "zh-Hans-TW"] {
        let built = test_prompt("Hello", Some("en-US"), target, None, options(false)).unwrap();
        assert!(
            built.prompt.starts_with("将以下文本翻译为中文，"),
            "{target}: {}",
            built.prompt
        );
    }
}

#[test]
fn wrong_language_retry_names_traditional_chinese() {
    for tag in ["zh-Hant", "zh-TW", "zh-Hant-TW", "zh-HK", "zht"] {
        let initial = test_prompt("Hello", Some("en-US"), tag, None, options(false)).unwrap();
        let retry = test_prompt(
            "Hello again",
            Some("en-US"),
            tag,
            Some("unrelated context"),
            PromptRouterOptions {
                enable_context: true,
                max_source_chars: 5,
                ..options(true)
            },
        )
        .unwrap();
        assert_eq!(retry.template_language, PromptTemplateLanguage::Chinese);
        assert!(retry.prompt.contains("繁体中文"));
        assert!(retry.prompt.contains("繁体字"));
        assert!(retry.prompt.ends_with("Hello"));
        assert_ne!(retry.prompt, initial.prompt);
        assert!(!retry.used_context);
        assert!(!retry.prompt.contains("unrelated context"));
    }

    let simplified = test_prompt("Hello", Some("en-US"), "zh-CN", None, options(true)).unwrap();
    assert!(simplified.prompt.starts_with("Translate into Chinese. "));
}

#[test]
fn router_uses_cn_template_for_en_to_zh() {
    let built = test_prompt(
        "Hello",
        Some("en-US"),
        "zh-CN",
        None,
        PromptRouterOptions {
            enable_context: false,
            retry_wrong_language: false,
            max_context_chars: 600,
            max_source_chars: 200,
        },
    )
    .unwrap();

    assert_eq!(built.template_language, PromptTemplateLanguage::Chinese);
    assert!(built.prompt.starts_with("将以下文本翻译为中文"));
}

#[test]
fn router_uses_cn_template_for_zh_to_en() {
    let built = test_prompt(
        "你好",
        Some("zh-CN"),
        "en-US",
        None,
        PromptRouterOptions {
            enable_context: false,
            retry_wrong_language: false,
            max_context_chars: 600,
            max_source_chars: 200,
        },
    )
    .unwrap();

    assert_eq!(built.template_language, PromptTemplateLanguage::Chinese);
    assert!(built.prompt.starts_with("将以下文本翻译为英语"));
}

#[test]
fn router_uses_en_template_for_ja_to_en() {
    let built = test_prompt(
        "こんにちは",
        Some("ja-JP"),
        "en",
        None,
        PromptRouterOptions {
            enable_context: false,
            retry_wrong_language: false,
            max_context_chars: 600,
            max_source_chars: 200,
        },
    )
    .unwrap();

    assert_eq!(built.template_language, PromptTemplateLanguage::English);
    assert!(built
        .prompt
        .starts_with("Translate the following segment into English"));
}

#[test]
fn uses_terminology_template_for_name_hints() {
    let built = test_prompt(
        "Holloway left.",
        Some("en"),
        "zh-CN",
        Some("Holloway 翻译成 霍洛威"),
        PromptRouterOptions {
            enable_context: true,
            retry_wrong_language: false,
            max_context_chars: 100,
            max_source_chars: 200,
        },
    )
    .unwrap();

    assert!(built.used_context);
    assert!(built
        .prompt
        .starts_with("参考下面的翻译：\nHolloway 翻译成 霍洛威\n\n将以下文本翻译为"));
    assert!(built.prompt.ends_with("不要额外解释：\nHolloway left."));
}

#[test]
fn clean_source_text_joins_spaced_cjk_characters() {
    let cleaned = clean_source_text("看 来 很 喜 欢 你 啊");
    assert_eq!(cleaned, "看来很喜欢你啊");
}

#[test]
fn clean_source_text_keeps_space_between_cjk_and_ascii() {
    let cleaned = clean_source_text("第 2 季 final");
    assert_eq!(cleaned, "第 2 季 final");
}

#[test]
fn clean_source_text_joins_cjk_punctuation_spacing() {
    let cleaned = clean_source_text("你 好 ， 世 界 ！");
    assert_eq!(cleaned, "你好，世界！");
}

#[test]
fn clean_source_text_preserves_korean_word_spacing() {
    let cleaned = clean_source_text("안녕 하세요 여러분");
    assert_eq!(cleaned, "안녕 하세요 여러분");
}

#[test]
fn is_untranslatable_text_rejects_short_noise() {
    assert!(is_untranslatable_text(""));
    assert!(is_untranslatable_text("  "));
    assert!(is_untranslatable_text(".."));
    assert!(is_untranslatable_text("）"));
    assert!(is_untranslatable_text("x"));
}

#[test]
fn is_untranslatable_text_accepts_valid_subtitle() {
    assert!(!is_untranslatable_text("看来很喜欢你啊"));
    assert!(!is_untranslatable_text("Hello, world"));
    assert!(!is_untranslatable_text("通往沙漠的所有交通被封鎖"));
    assert!(!is_untranslatable_text("No"));
    assert!(!is_untranslatable_text("OK"));
    assert!(!is_untranslatable_text("好的"));
}

#[test]
fn prompt_templates_match_hy_mt_contract() {
    let built = test_prompt(
        "你好世界",
        Some("zh-CN"),
        "en-US",
        None,
        PromptRouterOptions {
            enable_context: false,
            retry_wrong_language: false,
            max_context_chars: 600,
            max_source_chars: 200,
        },
    )
    .unwrap();
    assert_eq!(
        built.prompt,
        "将以下文本翻译为英语，注意只需要输出翻译后的结果，不要额外解释：\n\n你好世界"
    );

    let built = test_prompt(
        "こんにちは",
        Some("ja-JP"),
        "en-US",
        None,
        PromptRouterOptions {
            enable_context: false,
            retry_wrong_language: false,
            max_context_chars: 600,
            max_source_chars: 200,
        },
    )
    .unwrap();
    assert_eq!(
        built.prompt,
        "Translate the following segment into English, without additional explanation.\n\nこんにちは"
    );
}

#[test]
fn released_language_prompts_match_expected_templates() {
    for (tag, zh, en) in [
        ("zh-CN", "中文", "Chinese"),
        ("zh-TW", "繁体中文", "Traditional Chinese"),
        ("ja-JP", "日语", "Japanese"),
        ("ko-KR", "韩语", "Korean"),
        ("en-US", "英语", "English"),
        ("es-ES", "西班牙语", "Spanish"),
        ("fr-FR", "法语", "French"),
        ("de-DE", "德语", "German"),
    ] {
        let prompt = |source, retry| {
            test_prompt("The bell rang.", Some(source), tag, None, options(retry))
                .unwrap()
                .prompt
        };
        assert_eq!(
            prompt("zh-CN", false),
            format!(
            "将以下文本翻译为{zh}，注意只需要输出翻译后的结果，不要额外解释：\n\nThe bell rang."
        )
        );
        let recovery = if tag == "zh-TW" {
            format!("将以下文本翻译为{zh}，只输出繁体字译文，不要照抄原文或添加解释：\n\nThe bell rang.")
        } else {
            format!("Translate into {en}. Output only the {en} translation, without copying the source or adding explanations:\n\nThe bell rang.")
        };
        assert_eq!(prompt("ja-JP", true), recovery);
        let english = format!("Translate the following segment into {en}, without additional explanation.\n\nThe bell rang.");
        let target = language_catalog::fixture().resolve(tag).unwrap();
        assert_eq!(
            render_prompt(
                PromptTemplateLanguage::English,
                target,
                None,
                "The bell rang."
            )
            .prompt,
            english
        );
        if !tag.starts_with("zh") {
            assert_eq!(prompt("ja-JP", false), english);
        }
    }
}
