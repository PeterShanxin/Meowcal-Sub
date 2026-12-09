//! The main window sends only frozen preview data to a build-owned destination.
use crate::feedback::{history, local, valid_category, valid_issue_number, valid_title};
use age::x25519::Recipient;
use reqwest::{Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request};
use uuid::Uuid;
mod payload;
mod pending;
pub(crate) use payload::valid_name;

const INVALID: &str = "FEEDBACK_REJECTED";
const CONFIG: &str = "FEEDBACK_NOT_CONFIGURED";
const LARGE: &str = "FEEDBACK_TOO_LARGE";
const OFFLINE: &str = "FEEDBACK_OFFLINE";
const PENDING: &str = "FEEDBACK_PENDING";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct FeedbackRequest {
    request_id: Uuid,
    snapshot_id: String,
    #[serde(rename = "type")]
    category: String,
    description: String,
    material_ids: Vec<String>,
    public_report: PublicReport,
    files: Vec<payload::FileMeta>,
    private_files: Vec<payload::FileMeta>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PublicReport {
    title: String,
    basic: bool,
}

impl FeedbackRequest {
    fn validate(&self) -> Result<(), String> {
        if !valid_category(&self.category)
            || self.request_id.get_version() != Some(uuid::Version::Random)
            || !valid_title(&self.public_report.title)
            || self.description.trim().is_empty()
            || self.description.trim().chars().count() > 10000
            || self.material_ids.len() > 32
            || self.snapshot_id.len() > 100
            || self.material_ids.iter().any(|s| s.len() > 128)
        {
            return Err(INVALID.into());
        }
        Ok(())
    }
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    issue_number: u64,
    #[serde(skip_deserializing)]
    saved_to_history: bool,
}

pub(crate) fn receiver_origin() -> &'static str {
    option_env!("MEOWCAL_FEEDBACK_URL").unwrap_or_default()
}

struct Destination {
    endpoint: Url,
    recipient: Recipient,
}

impl Destination {
    fn new(origin: &str, recipient: &str) -> Result<Self, String> {
        let mut endpoint = Url::parse(origin).map_err(|_| CONFIG)?;
        if endpoint.scheme() != "https"
            || endpoint.host_str().is_none()
            || !endpoint.username().is_empty()
            || endpoint.password().is_some()
            || endpoint.query().is_some()
            || endpoint.fragment().is_some()
            || endpoint.path() != "/"
        {
            return Err(CONFIG.into());
        }
        endpoint.set_path("/v3/reports");
        Ok(Self {
            endpoint,
            recipient: recipient.parse().map_err(|_| CONFIG)?,
        })
    }
}

fn upload_timeout(bytes: usize) -> Duration {
    Duration::from_secs(40 + (bytes as u64).div_ceil(64 * 1024))
}

async fn upload(
    endpoint: Url,
    req_id: Uuid,
    category: &str,
    payload: Vec<u8>,
    version: &str,
) -> Result<Receipt, String> {
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(upload_timeout(payload.len()))
        .build()
        .map_err(|_| OFFLINE)?;
    let res = client
        .post(endpoint)
        .header("content-type", "application/octet-stream")
        .header("x-report-id", req_id.to_string())
        .header("x-app-version", version)
        .header("x-report-type", category)
        .body(payload)
        .send()
        .await
        .map_err(|_| OFFLINE)?;
    match res.status() {
        StatusCode::OK | StatusCode::CREATED => {}
        StatusCode::TOO_MANY_REQUESTS => return Err("FEEDBACK_RATE_LIMITED".into()),
        StatusCode::CONFLICT => return Err("FEEDBACK_DRAFT_CHANGED".into()),
        StatusCode::GONE => return Err("FEEDBACK_DRAFT_EXPIRED".into()),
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
        status if status.is_server_error() || status == StatusCode::ACCEPTED => {
            // The receiver reserves issue creation while its first response is
            // uncertain. Wait for that window instead of repeatedly resending.
            let retry_after = res.headers().get(reqwest::header::RETRY_AFTER);
            return Err(match retry_after {
                Some(raw) => {
                    let seconds = raw
                        .to_str()
                        .ok()
                        .and_then(|value| value.parse::<u32>().ok());
                    format!("{PENDING}:{}", seconds.unwrap_or(u32::MAX))
                }
                None => PENDING.into(),
            });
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
    while let Some(chunk) = res.chunk().await.map_err(|_| OFFLINE)? {
        if body.len() + chunk.len() > 1024 {
            return Err(PENDING.into());
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

#[tauri::command]
pub async fn feedback_send(
    window: tauri::WebviewWindow,
    request: Request<'_>,
) -> Result<Receipt, String> {
    crate::feedback::require_main(&window)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(INVALID.into());
    };
    if bytes.len() > payload::IPC_LIMIT {
        return Err(LARGE.into());
    }
    deliver(&window, bytes.clone()).await
}

fn destination() -> Result<Destination, String> {
    Destination::new(
        receiver_origin(),
        option_env!("MEOWCAL_FEEDBACK_RECIPIENT").unwrap_or_default(),
    )
}

async fn deliver(window: &tauri::WebviewWindow, bytes: Vec<u8>) -> Result<Receipt, String> {
    let destination = destination()?;
    let address = destination.endpoint.as_str().to_owned();
    let attempt = local::transaction(window, move |dir| {
        let (request, data) = payload::decode(&bytes)?;
        if let Some(old) = pending::load(dir)? {
            return if old.header.id == request.request_id {
                Ok(old)
            } else {
                Err("FEEDBACK_PREVIOUS_PENDING".into())
            };
        }
        let bytes = payload::build(&request, data, &destination.recipient)?;
        pending::stage(
            dir,
            pending::Attempt {
                header: pending::Header {
                    id: request.request_id,
                    category: request.category,
                    title: request.public_report.title,
                    destination: address,
                    version: env!("CARGO_PKG_VERSION").into(),
                },
                bytes,
            },
        )
    })
    .await?;
    send_attempt(window, destination.endpoint, attempt).await
}

async fn send_attempt(
    window: &tauri::WebviewWindow,
    endpoint: Url,
    attempt: pending::Attempt,
) -> Result<Receipt, String> {
    let header = attempt.header;
    if header.destination != endpoint.as_str() {
        return Err(CONFIG.into());
    }
    let result = upload(
        endpoint,
        header.id,
        &header.category,
        attempt.bytes,
        &header.version,
    )
    .await;
    let mut receipt = match result {
        Ok(receipt) => receipt,
        Err(error) => {
            // Definitive validation rejections can be edited. Timeouts,
            // rate limits, and unconfirmed responses retain the same attempt.
            if matches!(
                error.as_str(),
                INVALID
                    | "FEEDBACK_DRAFT_CHANGED"
                    | "FEEDBACK_DRAFT_EXPIRED"
                    | "FEEDBACK_BODY_TOO_LONG"
                    | "FEEDBACK_PAYLOAD_TOO_LARGE"
            ) {
                let id = header.id;
                local::transaction(window, move |dir| pending::clear(dir, id)).await?;
            }
            return Err(error);
        }
    };
    receipt.saved_to_history =
        history::record(window, receipt.issue_number, header.title, header.category)
            .await
            .is_ok();
    // The receipt is authoritative even if local cleanup fails. The receiver
    // can only return the same issue number if the frozen attempt is retried.
    let id = header.id;
    if local::transaction(window, move |dir| {
        // Keep any revised draft. Clean up the old draft before releasing the
        // pending slot so an interruption cannot resurrect a confirmed draft.
        local::clear_confirmed_draft(dir, id)?;
        pending::clear(dir, id)
    })
    .await
    .is_err()
    {
        tracing::warn!("Could not clear confirmed feedback attempt");
    }
    Ok(receipt)
}

#[tauri::command]
pub async fn feedback_pending_status(
    window: tauri::WebviewWindow,
) -> Result<Option<pending::Summary>, String> {
    local::transaction(&window, pending::summary).await
}

#[tauri::command]
pub async fn feedback_pending_retry(
    window: tauri::WebviewWindow,
    id: Uuid,
) -> Result<Receipt, String> {
    let destination = destination()?;
    let attempt = local::transaction(&window, move |dir| {
        pending::load(dir)?
            .filter(|attempt| attempt.header.id == id)
            .ok_or_else(|| pending::MISSING.to_owned())
    })
    .await?;
    send_attempt(&window, destination.endpoint, attempt).await
}

#[cfg(test)]
#[path = "feedback_send_tests.rs"]
mod tests;
