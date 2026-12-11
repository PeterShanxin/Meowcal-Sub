use super::output_script;
use super::text_utils::is_cjk_char;
use crate::language_catalog::{cached_language, Language};
use crate::translation_eligibility::Eligibility;
use std::collections::HashSet;

// Longest translation a subtitle cue can produce. Counts characters rather than
// UTF-8 bytes.
//
// This is a claim about cues, not about runaway generation - the ratio below is
// what catches a model that will not stop - so it only applies while the
// pipeline is judging subtitle shape. General screen text is longer by nature
// and its source is already bounded by `prompt_max_source_chars`.
const MAX_SUBTITLE_OUTPUT_CHARS: usize = 240;
const DEFAULT_OUTPUT_RATIO: usize = 4;
const MIN_SHORT_OUTPUT_CHARS: usize = 32;
// Short CJK phrases routinely expand into much longer natural English.
const CJK_TO_ENGLISH_RATIO: usize = 12;
const MIN_CJK_TO_ENGLISH_CHARS: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum TranslationOutputRejection {
    EmptyOutput,
    TooLong,
    RepetitionLoop,
    PromptEcho,
    WrongLanguage,
    GarbageTail,
}

impl TranslationOutputRejection {
    pub(crate) fn code(self) -> &'static str {
        match self {
            Self::EmptyOutput => "empty_output",
            Self::TooLong => "too_long",
            Self::RepetitionLoop => "repetition_loop",
            Self::PromptEcho => "prompt_echo",
            Self::WrongLanguage => "wrong_language",
            Self::GarbageTail => "garbage_tail",
        }
    }
}

pub(crate) fn validate_translation_output(
    source_text: &str,
    translated: &str,
    source_language: &str,
    target_language: &str,
    eligibility: Eligibility,
) -> Result<(), TranslationOutputRejection> {
    validate_for_target(
        source_text,
        translated,
        source_language,
        cached_language(target_language),
        eligibility,
    )
}

pub(crate) fn validate_for_target(
    source_text: &str,
    translated: &str,
    source_language: &str,
    target: Option<&Language>,
    eligibility: Eligibility,
) -> Result<(), TranslationOutputRejection> {
    let translated_chars = translated.chars().count();
    if translated.trim().is_empty() {
        return Err(TranslationOutputRejection::EmptyOutput);
    }
    if looks_like_prompt_echo(translated) {
        return Err(TranslationOutputRejection::PromptEcho);
    }
    // Preserve the stronger fault signal when corruption also exceeds a length limit.
    if meowcal_core::inference_health::has_garbage_tail(source_text, translated) {
        return Err(TranslationOutputRejection::GarbageTail);
    }
    if looks_repetition_loop(translated)
        || meowcal_core::inference_health::has_cjk_loop(source_text, translated)
    {
        return Err(TranslationOutputRejection::RepetitionLoop);
    }

    let target = target.ok_or(TranslationOutputRejection::WrongLanguage)?;
    if !length_ok(
        source_language,
        source_text,
        target,
        translated_chars,
        eligibility,
    ) {
        return Err(TranslationOutputRejection::TooLong);
    }
    if target.tag == "en" && is_probably_non_english_for_en_target(translated) {
        return Err(TranslationOutputRejection::WrongLanguage);
    }
    if wrong_script(&target.script, translated) && !keeps_a_latin_name(source_text, translated) {
        return Err(TranslationOutputRejection::WrongLanguage);
    }
    Ok(())
}

pub(crate) fn quality_issue_message(reason: TranslationOutputRejection) -> String {
    match reason {
        TranslationOutputRejection::GarbageTail => {
            "Translation output rejected as corrupted (symbol debris)."
        }
        TranslationOutputRejection::TooLong => {
            "Translation output rejected as corrupted (overlong output)."
        }
        TranslationOutputRejection::RepetitionLoop => {
            "Translation output rejected as corrupted (repetitive output)."
        }
        TranslationOutputRejection::PromptEcho => {
            "Translation output rejected as corrupted (prompt echo)."
        }
        TranslationOutputRejection::WrongLanguage => {
            "Translation output rejected as corrupted (incorrect output language)."
        }
        TranslationOutputRejection::EmptyOutput => {
            "Translation output rejected as corrupted (empty output)."
        }
    }
    .to_string()
}

fn is_cjk_source(source_language: &str, source_text: &str) -> bool {
    let language = source_language
        .split('-')
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    matches!(language.as_str(), "zh" | "ja" | "ko") || source_text.chars().any(is_cjk_char)
}

fn looks_like_prompt_echo(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("you are a subtitle translator")
        || (lower.contains("translate the subtitle") && lower.contains("subtitle:"))
        || (lower.contains("translate the following subtitle") && lower.contains("subtitle:"))
}

fn looks_repetition_loop(text: &str) -> bool {
    let tokens = tokenize_for_repetition(text);
    if tokens.len() < 8 {
        return false;
    }
    let mut streak = 1usize;
    let mut max_streak = 1usize;
    for i in 1..tokens.len() {
        if tokens[i] == tokens[i - 1] {
            streak += 1;
            max_streak = max_streak.max(streak);
        } else {
            streak = 1;
        }
    }
    if max_streak >= 4 {
        return true;
    }

    let unique: HashSet<&str> = tokens.iter().map(String::as_str).collect();
    if unique.len().saturating_mul(3) <= tokens.len() {
        return true;
    }
    if text.matches('/').count() >= 5 {
        let parts: Vec<String> = text
            .split('/')
            .map(|part| part.trim().to_ascii_lowercase())
            .filter(|part| !part.is_empty())
            .collect();
        if parts.len() >= 5 {
            let unique_parts: HashSet<&str> = parts.iter().map(String::as_str).collect();
            if unique_parts.len().saturating_mul(2) <= parts.len() {
                return true;
            }
        }
    }
    false
}

fn tokenize_for_repetition(text: &str) -> Vec<String> {
    text.split(|ch: char| !(ch.is_alphanumeric() || is_cjk_char(ch)))
        .map(|token| token.trim().to_ascii_lowercase())
        .filter(|token| !token.is_empty())
        .collect()
}

pub(super) fn length_ok(
    source_language: &str,
    source_text: &str,
    target: &Language,
    output_chars: usize,
    eligibility: Eligibility,
) -> bool {
    let (ratio, minimum) = length_budget(source_language, source_text, target);
    let source_chars = source_text.chars().count().max(1);
    (!eligibility.requires_subtitle_shape() || output_chars <= MAX_SUBTITLE_OUTPUT_CHARS)
        && output_chars <= source_chars.saturating_mul(ratio).max(minimum)
}

fn length_budget(source_language: &str, source_text: &str, target: &Language) -> (usize, usize) {
    let cjk = is_cjk_source(source_language, source_text);
    match target.script.as_str() {
        "Latn" if target.tag == "en" && cjk => (CJK_TO_ENGLISH_RATIO, MIN_CJK_TO_ENGLISH_CHARS),
        // Vowels and stacked consonants can take several scalar values per syllable.
        "Deva" | "Beng" | "Gujr" | "Taml" | "Telu" | "Thai" | "Khmr" | "Mymr" | "Tibt" => {
            if cjk {
                (12, 64)
            } else {
                (6, 48)
            }
        }
        // Keep the released Romance/German length limits. Short Chinese cues
        // translated into Malay and Indonesian can expand beyond four to one.
        "Latn" if cjk && !matches!(target.tag.as_str(), "es" | "fr" | "de") => (8, 48),
        "Arab" | "Hebr" | "Cyrl" if cjk => (8, 48),
        _ => (DEFAULT_OUTPUT_RATIO, MIN_SHORT_OUTPUT_CHARS),
    }
}

/// Preserve one title-case or uppercase Latin name, including Jean-Luc and
/// DVOŘÁK. Internal digits and mixed-case OCR debris still fail the guard.
fn looks_like_a_proper_name(text: &str) -> bool {
    let mut tokens = text.split_whitespace();
    let (Some(token), None) = (tokens.next(), tokens.next()) else {
        return false;
    };

    // Sentence punctuation around the name is the model's, not the name's.
    let token = token.trim_matches(|ch: char| !ch.is_alphanumeric());
    if token.is_empty() {
        return false;
    }
    token
        .split(['-', '\''])
        .all(|part| !part.is_empty() && is_one_name_part(part))
}

/// One hyphen- or apostrophe-separated piece of a name: `Dvořák`, `DVOŘÁK`, `O`.
fn is_one_name_part(part: &str) -> bool {
    if !part.chars().all(char::is_alphabetic) {
        return false;
    }
    let mut chars = part.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !first.is_uppercase() {
        return false;
    }
    // Either the rest stays lowercase or the whole part stays uppercase. A part
    // that mixes the two is the mangled shape, whichever way round it mixes.
    let rest: Vec<char> = chars.collect();
    rest.iter().all(|ch| !ch.is_uppercase()) || rest.iter().all(|ch| !ch.is_lowercase())
}

fn wrong_script(script: &str, text: &str) -> bool {
    let mut expected = 0;
    let mut letters = 0;
    let mut latin = 0;
    for ch in text.chars().filter(|ch| ch.is_alphabetic()) {
        letters += 1;
        expected += usize::from(output_script::matches(script, ch));
        latin += usize::from(output_script::matches("Latn", ch));
    }
    if letters == 0 {
        return false;
    }
    if expected > 0 {
        if matches!(script, "Hans" | "Hant" | "Jpan" | "Kore") {
            return false;
        }
        // Keep a translated phrase alongside a Latin brand, name or acronym
        // (`اذهب إلى Starbucks`, `GPU और CPU`), unless a third script outweighs the target's.
        let other = letters - expected - if script == "Latn" { 0 } else { latin };
        if other < expected {
            return false;
        }
    }
    // A short Latin name or acronym may be left untranslated in a subtitle.
    if latin == letters
        && (text.chars().filter(|ch| !ch.is_whitespace()).count() < 6
            || looks_like_a_proper_name(text))
    {
        return false;
    }
    true
}

/// A short Latin name lifted exactly from a longer cue (`iPhone 15` from
/// `Buy an iPhone 15 today.`), which subtitles often leave untranslated. The whole
/// cue copied back, the echo the script check exists for, is still rejected.
fn keeps_a_latin_name(source_text: &str, translated: &str) -> bool {
    let kept = translated.trim();
    kept != source_text.trim()
        && kept.split_whitespace().count() <= 3
        // Every word must look like a name, acronym or number, so a short phrase
        // copied back without its punctuation (`open the door`) is not exempt.
        && kept
            .split_whitespace()
            .all(|word| word.chars().any(|ch| ch.is_uppercase() || ch.is_ascii_digit()))
        && kept.chars().any(char::is_alphabetic)
        && kept
            .chars()
            .filter(|ch| ch.is_alphabetic())
            .all(|ch| output_script::matches("Latn", ch))
        && source_text.contains(kept)
}

// Keep the released English/CJK thresholds, including short mixed-language cues.
fn is_probably_non_english_for_en_target(text: &str) -> bool {
    let mut alphabetic_total = 0usize;
    let mut latin_letters = 0usize;
    let mut cjk_letters = 0usize;
    let mut non_whitespace_chars = 0usize;
    for ch in text.chars() {
        if !ch.is_whitespace() {
            non_whitespace_chars += 1;
        }
        if ch.is_alphabetic() {
            alphabetic_total += 1;
            if ch.is_ascii_alphabetic() {
                latin_letters += 1;
            }
        }
        if is_cjk_char(ch) {
            cjk_letters += 1;
        }
    }
    if cjk_letters == 0 {
        return false;
    }
    if latin_letters == 0 {
        return true;
    }
    if non_whitespace_chars < 6 && cjk_letters <= 1 {
        return false;
    }
    if non_whitespace_chars < 10 && cjk_letters < 3 {
        return false;
    }
    if cjk_letters.saturating_mul(100) < non_whitespace_chars.saturating_mul(30) {
        return false;
    }
    if alphabetic_total == 0 {
        return true;
    }
    latin_letters.saturating_mul(10) < alphabetic_total.saturating_mul(7)
}

#[cfg(test)]
#[path = "output_validation_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "output_script_tests.rs"]
mod script_tests;
