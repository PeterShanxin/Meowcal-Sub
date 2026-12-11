//! One measured HY-MT completion for the opt-in authored target evaluation.
use super::chat_wire::{ChatChoice, ChatCompletionRequest};
use super::output_validation::{length_ok, validate_for_target};
use super::{
    build_subtitle_translation_prompt, core_translation, output_script, PromptRouterOptions,
};
use crate::{language_catalog, translation_eligibility::Eligibility};
use serde::Serialize;
use std::time::Instant;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Measurement {
    pub script_ok: bool,
    pub length_ok: bool,
    pub clean_stop: bool,
    pub rejection: Option<&'static str>,
    pub latency_ms: u128,
    pub output_chars: usize,
    #[serde(skip)]
    pub output: String,
}

pub async fn measure(
    model: &str,
    source: &str,
    target: &str,
    cue: &str,
    corrective: bool,
) -> Result<Measurement, String> {
    let started = Instant::now();
    let options = PromptRouterOptions {
        enable_context: false,
        retry_wrong_language: corrective,
        max_context_chars: 0,
        max_source_chars: 300,
    };
    let prompt = build_subtitle_translation_prompt(cue, Some(source), target, None, options)
        .await
        .map_err(|e| e.to_string())?
        .ok_or("empty smoke cue")?;
    let request = ChatCompletionRequest::subtitle(model.into(), prompt.prompt);
    let response = core_translation::complete(&request, 30_000, None)
        .await
        .map_err(|e| e.to_string())?;
    let ChatChoice {
        message,
        finish_reason,
    } = response
        .choices
        .into_iter()
        .next()
        .ok_or("missing completion choice")?;
    let latency_ms = started.elapsed().as_millis();
    let output = message.content.trim().to_string();
    let language = language_catalog::cached_language(target).ok_or("unknown smoke target")?;
    let output_chars = output.chars().count();
    // Names and numeric cues get leeway in production. Authored sentences must
    // contain actual target-script letters, even when a short name would pass.
    let mut letters = 0;
    let mut expected = 0;
    for ch in output.chars().filter(|ch| ch.is_alphabetic()) {
        letters += 1;
        expected += usize::from(output_script::matches(&language.script, ch));
    }
    Ok(Measurement {
        script_ok: expected > 0 && expected * 2 > letters,
        length_ok: length_ok(
            source,
            cue,
            language,
            output_chars,
            Eligibility::SubtitleLike,
        ),
        clean_stop: finish_reason.as_deref() == Some("stop"),
        rejection: validate_for_target(
            cue,
            &output,
            source,
            Some(language),
            Eligibility::SubtitleLike,
        )
        .err()
        .map(|reason| reason.code()),
        latency_ms,
        output_chars,
        output,
    })
}
