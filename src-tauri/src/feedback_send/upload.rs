//! One delivery attempt: what the receiver answered, and whether it may have the report.
use super::INVALID;
use crate::feedback::{outbox::Report, valid_issue_number};
use reqwest::{Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use std::time::Duration;

const OFFLINE: &str = "FEEDBACK_OFFLINE";
pub(super) const PENDING: &str = "FEEDBACK_PENDING";
const RATE_LIMITED: &str = "FEEDBACK_RATE_LIMITED";
const EXPIRED: &str = "FEEDBACK_DRAFT_EXPIRED";

/// `OFFLINE` means no connection was made, so nothing was posted. After `PENDING`
/// the receiver may have the report.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SendError {
    code: String,
    /// Seconds the receiver asked the app to wait.
    #[serde(skip_serializing_if = "Option::is_none")]
    retry_after: Option<u32>,
}

impl From<String> for SendError {
    fn from(code: String) -> Self {
        Self {
            code,
            retry_after: None,
        }
    }
}

impl From<&str> for SendError {
    fn from(code: &str) -> Self {
        code.to_owned().into()
    }
}

impl SendError {
    /// The same report can still be posted.
    pub(super) fn temporary(&self) -> bool {
        [OFFLINE, PENDING, RATE_LIMITED].contains(&self.code.as_str())
    }
    /// The receiver dropped an earlier upload of this report without posting it.
    pub(super) fn expired(&self) -> bool {
        self.code == EXPIRED
    }
    fn wait(code: &str, response: &reqwest::Response) -> Self {
        let retry_after = response.headers().get(reqwest::header::RETRY_AFTER);
        Self {
            code: code.into(),
            // An unreadable time must not lead to an early retry.
            retry_after: retry_after.map(|value| {
                let seconds = value.to_str().ok().and_then(|text| text.parse().ok());
                seconds.unwrap_or(u32::MAX)
            }),
        }
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub(super) issue_number: u64,
    #[serde(skip_deserializing)]
    pub(super) saved_to_history: bool,
}

pub(super) fn upload_timeout(bytes: usize) -> Duration {
    Duration::from_secs(40 + (bytes as u64).div_ceil(64 * 1024))
}

pub(super) async fn upload(
    endpoint: Url,
    report: &Report,
    timeout: Duration,
) -> Result<Receipt, SendError> {
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(timeout)
        .build()
        .map_err(|_| OFFLINE)?;
    let res = client
        .post(endpoint)
        .header("content-type", "application/octet-stream")
        .header("x-report-id", report.id.to_string())
        .header("x-app-version", &report.version)
        .header("x-app-windows", &report.windows)
        .header("x-report-type", &report.category)
        .body(report.payload.clone())
        .send()
        .await
        .map_err(|error| if error.is_connect() { OFFLINE } else { PENDING })?;
    match res.status() {
        StatusCode::OK | StatusCode::CREATED => {}
        StatusCode::TOO_MANY_REQUESTS => return Err(SendError::wait(RATE_LIMITED, &res)),
        StatusCode::CONFLICT => return Err("FEEDBACK_DRAFT_CHANGED".into()),
        StatusCode::GONE => return Err(EXPIRED.into()),
        StatusCode::PAYLOAD_TOO_LARGE => {
            #[derive(Deserialize)]
            struct Rejection {
                error: String,
            }
            let body = reply_body(res).await.unwrap_or_default();
            let rejection = serde_json::from_slice::<Rejection>(&body).ok();
            return Err(match rejection.as_ref().map(|r| r.error.as_str()) {
                Some("FEEDBACK_BODY_TOO_LONG") => "FEEDBACK_BODY_TOO_LONG",
                _ => "FEEDBACK_PAYLOAD_TOO_LARGE",
            }
            .into());
        }
        status
            if status.is_server_error()
                || matches!(status, StatusCode::ACCEPTED | StatusCode::REQUEST_TIMEOUT) =>
        {
            return Err(SendError::wait(PENDING, &res))
        }
        _ => return Err(INVALID.into()),
    }
    let body = reply_body(res).await?;
    let receipt: Receipt = serde_json::from_slice(&body).map_err(|_| PENDING)?;
    if !valid_issue_number(receipt.issue_number) {
        return Err(PENDING.into());
    }
    Ok(receipt)
}

async fn reply_body(mut res: reqwest::Response) -> Result<Vec<u8>, String> {
    let mut body = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| PENDING)? {
        if body.len() + chunk.len() > 1024 {
            return Err(PENDING.into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

#[cfg(test)]
#[path = "upload_tests.rs"]
mod tests;
