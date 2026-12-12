use super::tests::test_prompt;
use super::*;

#[test]
fn language_recovery_changes_the_instruction_and_omits_context() {
    for (source, target, label) in [
        ("下一班列车将在五分钟后到站", "en-US", "English"),
        ("The train arrives soon.", "zh-CN", "Chinese"),
    ] {
        let options = PromptRouterOptions {
            enable_context: true,
            retry_wrong_language: true,
            max_context_chars: 600,
            max_source_chars: 300,
        };
        let recovery =
            test_prompt(source, None, target, Some("unrelated context"), options).unwrap();
        let initial = test_prompt(
            source,
            None,
            target,
            None,
            PromptRouterOptions {
                retry_wrong_language: false,
                ..options
            },
        )
        .unwrap();
        assert!(!recovery.used_context);
        assert!(!recovery.prompt.contains("unrelated context"));
        assert!(recovery
            .prompt
            .contains(&format!("Output only the {label} translation")));
        assert!(recovery.prompt.ends_with(source));
        assert_ne!(recovery.prompt, initial.prompt);
    }
}

#[test]
fn every_catalog_target_uses_its_prompt_names_in_both_templates_and_recovery() {
    for target in language_catalog::fixture().translation_targets() {
        for source in ["zh", "en"] {
            for retry_wrong_language in [false, true] {
                let options = PromptRouterOptions {
                    enable_context: false,
                    retry_wrong_language,
                    max_context_chars: 0,
                    max_source_chars: 200,
                };
                let built =
                    test_prompt("A new bell.", Some(source), &target.tag, None, options).unwrap();
                let chinese = if retry_wrong_language {
                    target.tag == "zh-Hant"
                } else {
                    source == "zh" || target.tag.starts_with("zh-") || target.tag == "yue"
                };
                let (template, label) = if chinese {
                    (PromptTemplateLanguage::Chinese, &target.prompt_name.zh)
                } else {
                    (PromptTemplateLanguage::English, &target.prompt_name.en)
                };
                assert_eq!(template, built.template_language);
                assert!(built.prompt.contains(label), "{}", target.tag);
            }
        }
    }
}
