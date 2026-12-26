//! Bounded source/context prompts for HY-MT translation.

use super::text_utils::is_cjk_compactable_char;
use super::LlmError;
use crate::language_catalog::{self, Catalog};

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

pub async fn build_subtitle_translation_prompt(
    source_text: &str,
    src_lang: Option<&str>,
    tgt_lang: &str,
    context_text: Option<&str>,
    options: PromptRouterOptions,
) -> Result<Option<BuiltPrompt>, LlmError> {
    let catalog = language_catalog::get().await.map_err(LlmError::ApiError)?;
    build_prompt(
        catalog,
        source_text,
        src_lang,
        tgt_lang,
        context_text,
        options,
    )
}

fn build_prompt(
    catalog: &Catalog,
    source_text: &str,
    src_lang: Option<&str>,
    tgt_lang: &str,
    context_text: Option<&str>,
    options: PromptRouterOptions,
) -> Result<Option<BuiltPrompt>, LlmError> {
    let cleaned_source = clean_source_text(source_text);
    if cleaned_source.is_empty() {
        return Ok(None);
    }
    let target = catalog
        .resolve_target(tgt_lang)
        .ok_or_else(|| LlmError::ApiError("INVALID_LANGUAGE_PAIR".into()))?;
    let src_primary = src_lang
        .map(|s| catalog.resolve(s).map_or(s, |l| &l.tag))
        .and_then(primary_lang);
    let tgt_primary = primary_lang(&target.tag).unwrap_or_default();
    let template_language = if is_zh_family(&tgt_primary)
        || src_primary.as_deref().map(is_zh_family).unwrap_or(false)
    {
        PromptTemplateLanguage::Chinese
    } else {
        PromptTemplateLanguage::English
    };

    let clipped_source = truncate_chars(&cleaned_source, options.max_source_chars);
    if options.retry_wrong_language {
        if target.tag == "zh-Hant" {
            let label = &target.prompt_name.zh;
            return Ok(Some(BuiltPrompt {
                prompt: format!(
                    "将以下文本翻译为{label}，只输出繁体字译文，不要照抄原文或添加解释：\n\n{clipped_source}"
                ),
                template_language: PromptTemplateLanguage::Chinese,
                used_context: false,
            }));
        }
        let target = &target.prompt_name.en;
        return Ok(Some(BuiltPrompt {
            prompt: format!(
                "Translate into {target}. Output only the {target} translation, \
                 without copying the source or adding explanations:\n\n{clipped_source}"
            ),
            template_language: PromptTemplateLanguage::English,
            used_context: false,
        }));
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

    Ok(Some(render_prompt(
        template_language,
        target,
        context.as_deref(),
        &clipped_source,
    )))
}

fn render_prompt(
    template_language: PromptTemplateLanguage,
    target: &language_catalog::Language,
    context: Option<&str>,
    clipped_source: &str,
) -> BuiltPrompt {
    let target_label = match template_language {
        PromptTemplateLanguage::Chinese => &target.prompt_name.zh,
        PromptTemplateLanguage::English => &target.prompt_name.en,
    };

    let (used_context, prompt) = match (template_language, context) {
        // HY-MT's terminology-intervention template; the context is name
        // pairs ("X 翻译成 Y"), one per line.
        (PromptTemplateLanguage::Chinese, Some(ctx)) => (
            true,
            format!(
                "参考下面的翻译：\n{ctx}\n\n将以下文本翻译为{target_label}，\
                 注意只需要输出翻译后的结果，不要额外解释：\n{clipped_source}"
            ),
        ),
        (PromptTemplateLanguage::English, Some(ctx)) => (
            true,
            format!(
                "Refer to the following translations:\n{ctx}\n\nTranslate the following \
                 segment into {target_label}, without additional explanation.\n\n\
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

    BuiltPrompt {
        prompt,
        template_language,
        used_context,
    }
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

/// The part of `text` that a prompt carries.
pub fn prompt_source(text: &str, max_chars: usize) -> String {
    truncate_chars(&clean_source_text(text), max_chars)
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

#[cfg(test)]
#[path = "prompt_router_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "prompt_router_recovery_tests.rs"]
mod recovery_tests;
