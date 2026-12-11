//! Bounded source/context prompts for HY-MT translation.

use super::text_utils::is_cjk_compactable_char;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PromptTemplateLanguage {
    Chinese,
    English,
}

#[derive(Debug, Clone, Copy)]
pub struct PromptRouterOptions {
    pub enable_context: bool,
    pub retry_wrong_language: bool,
    pub max_context_chars: usize,
    pub max_source_chars: usize,
}

#[derive(Debug, Clone)]
pub struct BuiltPrompt {
    pub prompt: String,
    pub template_language: PromptTemplateLanguage,
    pub used_context: bool,
}

pub fn build_subtitle_translation_prompt(
    source_text: &str,
    src_lang: Option<&str>,
    tgt_lang: &str,
    context_text: Option<&str>,
    options: PromptRouterOptions,
) -> Option<BuiltPrompt> {
    let cleaned_source = clean_source_text(source_text);
    if cleaned_source.is_empty() {
        return None;
    }

    let src_primary = src_lang.and_then(primary_lang);
    let tgt_primary = primary_lang(tgt_lang).unwrap_or_else(|| "und".to_string());
    let template_language = if is_zh_family(&tgt_primary)
        || src_primary.as_deref().map(is_zh_family).unwrap_or(false)
    {
        PromptTemplateLanguage::Chinese
    } else {
        PromptTemplateLanguage::English
    };

    let target_label = target_language_label(tgt_lang, template_language);

    let clipped_source = truncate_chars(&cleaned_source, options.max_source_chars);
    if options.retry_wrong_language {
        let target = target_language_label(tgt_lang, PromptTemplateLanguage::English);
        return Some(BuiltPrompt {
            prompt: format!(
                "Translate into {target}. Output only the {target} translation, \
                 without copying the source or adding explanations:\n\n{clipped_source}"
            ),
            template_language: PromptTemplateLanguage::English,
            used_context: false,
        });
    }

    let context = if options.enable_context {
        context_text
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(|value| clip_context_keep_recent_lines(value, options.max_context_chars))
            .filter(|value| !value.is_empty())
    } else {
        None
    };

    let (used_context, prompt) = match (template_language, context) {
        (PromptTemplateLanguage::Chinese, Some(ctx)) => (
            true,
            format!(
                "{ctx}\n参考上面的信息，把下面的文本翻译成{target_label}，\
                 注意不需要翻译上文，也不要额外解释：\n{clipped_source}"
            ),
        ),
        (PromptTemplateLanguage::English, Some(ctx)) => (
            true,
            format!(
                "{ctx}\nBased on the information above, translate the text below into \
                 {target_label}. Do not translate the context or add explanations:\n\
                 {clipped_source}"
            ),
        ),
        (PromptTemplateLanguage::Chinese, None) => (
            false,
            format!(
                "将以下文本翻译为{target_label}，注意只需要输出翻译后的结果，\
                 不要额外解释：\n\n{clipped_source}"
            ),
        ),
        (PromptTemplateLanguage::English, None) => (
            false,
            format!(
                "Translate the following segment into {target_label}, without additional explanation.\
                 \n\n{clipped_source}"
            ),
        ),
    };

    Some(BuiltPrompt {
        prompt,
        template_language,
        used_context,
    })
}

/// Rejects cleaned noise while allowing a single CJK character.
pub fn is_untranslatable_text(text: &str) -> bool {
    let cleaned = clean_source_text(text);

    if cleaned.is_empty() {
        return true;
    }

    let cjk_count = cleaned
        .chars()
        .filter(|c| is_cjk_compactable_char(*c))
        .count();
    let alpha_count = cleaned.chars().filter(|c| c.is_alphabetic()).count();
    cjk_count + alpha_count < 2
}

pub fn clean_source_text(text: &str) -> String {
    let collapsed = collapse_whitespace(text);
    normalize_ocr_spaced_cjk(&collapsed).trim().to_string()
}

fn collapse_whitespace(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut in_space = false;
    for ch in text.chars() {
        if ch.is_whitespace() {
            if !in_space {
                out.push(' ');
                in_space = true;
            }
        } else {
            in_space = false;
            out.push(ch);
        }
    }
    out
}

fn normalize_ocr_spaced_cjk(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut previous_emitted: Option<char> = None;

    while let Some(ch) = chars.next() {
        if ch == ' ' {
            let next = chars.peek().copied();
            if let (Some(prev), Some(next_ch)) = (previous_emitted, next) {
                if should_join_without_space(prev, next_ch) {
                    continue;
                }
            }
            out.push(ch);
            previous_emitted = Some(ch);
            continue;
        }

        out.push(ch);
        previous_emitted = Some(ch);
    }

    out
}

fn should_join_without_space(prev: char, next: char) -> bool {
    let prev_cjk_like = is_cjk_compactable_char(prev) || is_cjk_punctuation(prev);
    let next_cjk_like = is_cjk_compactable_char(next) || is_cjk_punctuation(next);
    prev_cjk_like && next_cjk_like
}

fn is_cjk_punctuation(ch: char) -> bool {
    matches!(
        ch,
        '，' | '。'
            | '！'
            | '？'
            | '：'
            | '；'
            | '、'
            | '（'
            | '）'
            | '「'
            | '」'
            | '《'
            | '》'
            | '“'
            | '”'
            | '‘'
            | '’'
            | '…'
            | '·'
    )
}

pub(super) fn truncate_chars(text: &str, max_chars: usize) -> String {
    if max_chars == 0 {
        return String::new();
    }

    if text.chars().count() <= max_chars {
        return text.to_string();
    }

    text.chars().take(max_chars).collect::<String>()
}

fn clip_context_keep_recent_lines(text: &str, max_chars: usize) -> String {
    if max_chars == 0 {
        return String::new();
    }

    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect();
    if lines.is_empty() {
        return String::new();
    }

    let mut kept_rev: Vec<String> = Vec::new();
    let mut chars_used = 0usize;
    for line in lines.iter().rev() {
        let additional = line.chars().count() + if kept_rev.is_empty() { 0 } else { 1 };
        if chars_used + additional > max_chars {
            if kept_rev.is_empty() {
                // Single overlong line: truncate it rather than returning empty.
                return truncate_chars(line, max_chars);
            }
            break;
        }
        kept_rev.push((*line).to_string());
        chars_used += additional;
    }

    kept_rev.reverse();
    let mut joined = kept_rev.join("\n");
    if joined.chars().count() > max_chars {
        joined = truncate_chars(&joined, max_chars);
    }
    joined
}

pub fn primary_lang(tag: &str) -> Option<String> {
    let trimmed = tag.trim();
    if trimmed.is_empty() {
        return None;
    }

    let primary = trimmed.split('-').next().unwrap_or(trimmed).trim();
    if primary.is_empty() {
        return None;
    }

    Some(primary.to_ascii_lowercase())
}

pub fn is_zh_family(primary: &str) -> bool {
    matches!(primary, "zh" | "yue")
}

/// True for a Chinese tag written in Traditional characters: a `Hant` script
/// subtag, or a Taiwan, Hong Kong or Macau region without a `Hans` subtag.
fn is_traditional_chinese(tag: &str) -> bool {
    let mut subtags = tag.trim().split(['-', '_']).map(str::to_ascii_lowercase);
    if subtags.next().as_deref() != Some("zh") {
        return false;
    }
    let rest: Vec<String> = subtags.collect();
    if rest.iter().any(|subtag| subtag == "hans") {
        return false;
    }
    rest.iter()
        .any(|subtag| matches!(subtag.as_str(), "hant" | "tw" | "hk" | "mo"))
}

fn target_language_label(tag: &str, template_language: PromptTemplateLanguage) -> String {
    if is_traditional_chinese(tag) {
        return match template_language {
            PromptTemplateLanguage::Chinese => "繁体中文",
            PromptTemplateLanguage::English => "Traditional Chinese",
        }
        .to_string();
    }
    let primary = primary_lang(tag).unwrap_or_else(|| "und".to_string());
    let primary = primary.as_str();
    match template_language {
        PromptTemplateLanguage::Chinese => match primary {
            "zh" => "中文".to_string(),
            "yue" => "粤语".to_string(),
            "en" => "英语".to_string(),
            "ja" => "日语".to_string(),
            "ko" => "韩语".to_string(),
            "fr" => "法语".to_string(),
            "de" => "德语".to_string(),
            "es" => "西班牙语".to_string(),
            _ => primary.to_string(),
        },
        PromptTemplateLanguage::English => match primary {
            "zh" => "Chinese".to_string(),
            "yue" => "Cantonese".to_string(),
            "en" => "English".to_string(),
            "ja" => "Japanese".to_string(),
            "ko" => "Korean".to_string(),
            "fr" => "French".to_string(),
            "de" => "German".to_string(),
            "es" => "Spanish".to_string(),
            _ => primary.to_string(),
        },
    }
}

#[cfg(test)]
#[path = "prompt_router_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "prompt_router_recovery_tests.rs"]
mod recovery_tests;
