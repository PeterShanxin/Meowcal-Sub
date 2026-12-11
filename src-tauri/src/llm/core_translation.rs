use super::chat_wire::{ChatCompletionRequest, ChatCompletionResponse};
use super::{LlmError, ReadyState};
use crate::language_catalog::canonical_tag;

pub(super) fn runs_on_cpu(config: &crate::config::LocalEngineConfig) -> bool {
    config.managed_runtime.is_some()
        && (config.cpu_only
            || crate::core_client::cached_status().is_some_and(|status| {
                status.ready && status.acceleration.as_deref() == Some("cpu")
            }))
}

pub(super) fn is_available() -> bool {
    crate::core_client::cached_status()
        .map(|status| status.installed)
        .unwrap_or(false)
}

pub(super) fn ready_state() -> ReadyState {
    if crate::core_client::recovering() {
        return ReadyState::Recovering;
    }
    if crate::core_client::recovery_failed() {
        return ReadyState::RecoveryFailed;
    }
    match crate::core_client::cached_status() {
        Some(status) if status.ready => ReadyState::Ready,
        _ => ReadyState::NotReady,
    }
}

pub(super) fn notes() -> String {
    if crate::core_client::recovering() {
        return "Translation engine is recovering. Please wait.".into();
    }
    if crate::core_client::recovery_failed() {
        return "Engine recovery failed. Translation retries it shortly.".into();
    }
    match crate::core_client::cached_status() {
        Some(status) if status.ready => "Local Translation Engine is ready.".to_string(),
        Some(status) if status.installed => {
            "Local Translation Engine is installed but stopped.".to_string()
        }
        Some(_) => "Local Translation Engine is not installed.".to_string(),
        None => "Local Translation Engine has not been checked.".to_string(),
    }
}

pub(super) async fn models() -> Result<Vec<String>, LlmError> {
    let status = crate::core_client::status()
        .await
        .map_err(LlmError::ApiError)?;
    Ok(status
        .installed
        .then_some(status.model)
        .into_iter()
        .collect())
}

pub(super) async fn is_ready() -> Result<bool, LlmError> {
    crate::core_client::status()
        .await
        .map(|status| status.ready)
        .map_err(LlmError::ApiError)
}

pub(super) async fn complete(
    request: &ChatCompletionRequest,
    timeout_ms: u64,
    deadline: Option<std::time::Instant>,
) -> Result<ChatCompletionResponse, LlmError> {
    let request = serde_json::to_value(request)
        .map_err(|error| LlmError::ApiError(format!("Invalid Core request: {error}")))?;
    let response = match crate::core_client::complete_with_deadline(request, timeout_ms, deadline)
        .await
    {
        Ok(response) => response,
        Err(error) if error == crate::core_client::CUE_TIMEOUT => return Err(LlmError::CueTimeout),
        Err(error) => {
            if super::transport_errors::is_transient(&LlmError::ApiError(error.clone())) {
                crate::core_client::recover_transport();
            }
            return Err(LlmError::ApiError(error));
        }
    };
    serde_json::from_value(response)
        .map_err(|error| LlmError::ApiError(format!("Failed to parse response: {error}")))
}

pub(super) async fn complete_translation(
    request: &ChatCompletionRequest,
    config: &crate::config::LocalEngineConfig,
    deadline: Option<std::time::Instant>,
    text: &str,
    languages: (&str, &str),
    max_source_chars: usize,
    used_context: bool,
) -> Result<ChatCompletionResponse, LlmError> {
    let source = super::prompt_router::truncate_chars(
        &super::prompt_router::clean_source_text(text),
        max_source_chars,
    );
    let (source_language, target_language) = languages;
    let response = complete(
        request,
        config.timeout_ms as u64,
        deadline.filter(|_| runs_on_cpu(config)),
    )
    .await?;
    validate_completion(
        response,
        request.max_tokens,
        &source,
        canonical_tag(source_language),
        canonical_tag(target_language),
        used_context,
    )
}

pub(super) fn validate_completion(
    response: ChatCompletionResponse,
    max_tokens: u32,
    source: &str,
    source_language: &str,
    target_language: &str,
    used_context: bool,
) -> Result<ChatCompletionResponse, LlmError> {
    let choice = response.choices.first();
    let output = choice
        .map(|choice| choice.message.content.trim())
        .unwrap_or_default();
    let result = validate_response(source, output, source_language, target_language);
    tracing::info!(finish_reason = ?choice.and_then(|choice| choice.finish_reason.as_deref()),
        completion_tokens = response.completion_tokens(), max_tokens,
        source_chars = source.chars().count(), output_chars = output.chars().count(),
        receipt = ?response.inference_receipt, "Managed inference result");
    if let Err(reason) = result {
        tracing::warn!(
            error_code = "low_quality_output",
            quality_issue = reason.code(),
            "Managed inference rejected"
        );
        use super::output_validation::TranslationOutputRejection;
        if (used_context && reason == TranslationOutputRejection::TooLong)
            || reason == TranslationOutputRejection::WrongLanguage
        {
            // Retry or replay classification precedes a runtime probe, which
            // would make the producing engine unavailable to this cue.
            return Err(super::RejectedOutput::new(
                output.to_owned(),
                response.inference_receipt,
                reason,
            )
            .into());
        }
        if let Some(receipt) = response.inference_receipt.as_ref() {
            crate::core_client::recover_inference(receipt.clone(), reason.code());
        }
        return Err(LlmError::TranslationError(
            super::output_validation::quality_issue_message(reason),
        ));
    }
    Ok(response)
}

fn validate_response(
    source: &str,
    output: &str,
    source_language: &str,
    target_language: &str,
) -> Result<(), super::output_validation::TranslationOutputRejection> {
    use super::output_validation::{validate_translation_output, TranslationOutputRejection};
    // Formatting can discard everything after a blank line. Preserve evidence
    // of corrupt generation before stripping headers or explanations.
    let raw = validate_translation_output(
        source,
        output,
        source_language,
        target_language,
        crate::translation_eligibility::Eligibility::AnyText,
    );
    if matches!(
        raw,
        Err(TranslationOutputRejection::TooLong
            | TranslationOutputRejection::RepetitionLoop
            | TranslationOutputRejection::GarbageTail
            | TranslationOutputRejection::PromptEcho)
    ) {
        return raw;
    }
    let sanitized = super::subtitle_output::sanitize_subtitle_translation_output(output);
    validate_translation_output(
        source,
        &sanitized,
        source_language,
        target_language,
        crate::translation_eligibility::Eligibility::AnyText,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn contextual_length_and_wrong_language_rejections_defer_corruption_reporting() {
        let long = "我们只有十分钟，必须立刻离开这里。".repeat(3);
        for (output, used_context, deferred) in [
            (long.as_str(), true, true),
            (long.as_str(), false, false),
            ("The train will arrive soon.", true, true),
            ("The train will arrive soon.", false, true),
            ("房间是空的。\n\n---+", true, false),
            (
                "你好你好你好你好你好你好你好你好你好你好你好你好",
                true,
                false,
            ),
        ] {
            let response = serde_json::from_value(serde_json::json!({
                "choices": [{"message": {"role": "assistant", "content": output}}]
            }))
            .unwrap();
            let error = validate_completion(response, 120, "Not yet.", "en", "zh", used_context)
                .unwrap_err();
            assert_eq!(matches!(error, LlmError::RejectedOutput(_)), deferred);
        }
    }

    #[test]
    fn rejects_debris_before_sanitization_can_hide_it() {
        assert!(validate_response("The ferry leaves.", "渡轮离开。\n\n---+", "en", "zh").is_err());
        assert!(validate_response("Hello", "你好你好你好你好你好你好", "en", "zh").is_err());
        assert!(validate_response(
            "Hello",
            &format!("你好。\n\n{}", "garbage ".repeat(30)),
            "en",
            "zh"
        )
        .is_err());
        assert!(validate_response("Saber", "Translation: Saber", "en", "zh").is_ok());
        assert!(validate_response(
            "你好",
            "Translation: Hello.\n\nYou are a subtitle translator",
            "zh",
            "en"
        )
        .is_err());
    }
    #[test]
    fn normal_length_limited_general_text_remains_usable() {
        let output: String = (1..=30)
            .map(|index| format!("这是第{index}段屏幕文字。"))
            .collect();
        let response: ChatCompletionResponse = serde_json::from_value(serde_json::json!({
            "choices":[{"message":{"role":"assistant","content":output},"finish_reason":"length"}],
            "usage":{"completion_tokens":120}, "inferenceReceipt":"test"
        }))
        .unwrap();
        let choice = &response.choices[0];
        assert_eq!(choice.finish_reason.as_deref(), Some("length"));
        assert!(validate_response(
            &"This is ordinary screen text. ".repeat(30),
            &choice.message.content,
            "en",
            "zh"
        )
        .is_ok());
    }
}
