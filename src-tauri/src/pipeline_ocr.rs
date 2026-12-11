use crate::pipeline_session::PipelineToken;

pub(crate) fn log_rejection(
    token: PipelineToken,
    reason: crate::ocr_gate::OcrRejection,
    text: &str,
    min_chars: usize,
) {
    tracing::debug!(
        session_id = token.session_id,
        capture_id = token.capture_id,
        reason = reason.as_str(),
        source_chars = text.chars().count(),
        min_chars,
        "OCR text rejected"
    );
}
