//! Sends one detection batch to the user's provider. The key and the
//! subtitle text never reach the logs; only status codes do.

use super::prompt::{answer_text, parse_names, request_body, DetectionBatch};
use super::{Endpoint, RequestStyle};
use crate::names::NameKind;
use std::time::Duration;

const REQUEST_TIMEOUT: Duration = Duration::from_secs(20);
/// The Messages API version the request is written for.
const ANTHROPIC_VERSION: &str = "2023-06-01";

/// Why a batch found nothing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CloudError {
    /// The provider refused the key (401 or 403). Detection stops for the
    /// session rather than sending more lines that will be refused.
    Refused,
    /// Too many requests, no credit left, or the provider is overloaded.
    Limited,
    /// Network trouble, another status, or an answer that could not be read.
    Failed(String),
}

pub struct CloudDetector {
    client: reqwest::Client,
    endpoint: Endpoint,
    key: String,
}

impl CloudDetector {
    pub fn new(endpoint: Endpoint, key: String) -> Result<Self, CloudError> {
        let client = reqwest::Client::builder()
            .timeout(REQUEST_TIMEOUT)
            .build()
            .map_err(|e| CloudError::Failed(format!("client: {e}")))?;
        Ok(Self {
            client,
            endpoint,
            key,
        })
    }

    pub fn provider(&self) -> &'static str {
        self.endpoint.provider
    }

    pub async fn detect(
        &self,
        batch: &DetectionBatch,
    ) -> Result<Vec<(String, NameKind)>, CloudError> {
        let request = self.client.post(&self.endpoint.url);
        let request = match self.endpoint.style {
            RequestStyle::Anthropic => request
                .header("x-api-key", &self.key)
                .header("anthropic-version", ANTHROPIC_VERSION),
            _ => request.bearer_auth(&self.key),
        };
        let response = request
            .json(&request_body(&self.endpoint, batch))
            .send()
            .await
            .map_err(|e| CloudError::Failed(describe(&e)))?;
        let status = response.status().as_u16();
        if !response.status().is_success() {
            let detail = response.text().await.unwrap_or_default();
            return Err(classify(status, &detail));
        }
        let value: serde_json::Value = response
            .json()
            .await
            .map_err(|_| CloudError::Failed("unreadable answer".into()))?;
        let answer = answer_text(&value).ok_or_else(|| CloudError::Failed("no answer".into()))?;
        Ok(parse_names(&answer))
    }
}

/// What a refused request means for the user. Gemini answers a bad key with
/// 400 rather than 401, and every provider answers an unknown model with 404,
/// so both count as a refusal of the key or the model.
pub(super) fn classify(status: u16, detail: &str) -> CloudError {
    match status {
        401 | 403 | 404 => CloudError::Refused,
        400 if detail.to_ascii_lowercase().contains("api key") => CloudError::Refused,
        // 529 is Anthropic's "overloaded".
        429 | 529 => CloudError::Limited,
        _ => CloudError::Failed(format!("status {status}")),
    }
}

/// A network error without its URL, which could carry a custom host's path.
fn describe(error: &reqwest::Error) -> String {
    if error.is_timeout() {
        "timeout".into()
    } else if error.is_connect() {
        "connect".into()
    } else {
        "request".into()
    }
}
