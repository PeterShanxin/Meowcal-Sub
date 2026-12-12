//! The main window sends only frozen preview data to a build-owned destination.
use crate::feedback::{history, valid_category, valid_issue_number, valid_title};
use age::x25519::Recipient;
use reqwest::{Client, StatusCode, Url};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::ipc::{InvokeBody, Request};
use uuid::Uuid;
mod payload;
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

pub(crate) fn receiver_url(origin: &str) -> Option<Url> {
    let endpoint = Url::parse(origin).ok()?;
    if endpoint.scheme() != "https"
        || endpoint.host_str().is_none()
        || !endpoint.username().is_empty()
        || endpoint.password().is_some()
        || endpoint.query().is_some()
        || endpoint.fragment().is_some()
        || endpoint.path() != "/"
    {
        return None;
    }
    Some(endpoint)
}

struct Destination {
    endpoint: Url,
    recipient: Recipient,
}

impl Destination {
    fn new(origin: &str, recipient: &str) -> Result<Self, String> {
        let mut endpoint = receiver_url(origin).ok_or(CONFIG)?;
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
        .header("x-app-version", env!("CARGO_PKG_VERSION"))
        .header("x-app-windows", crate::feedback::windows_label())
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
            return Err(PENDING.into())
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

async fn deliver(window: &tauri::WebviewWindow, bytes: Vec<u8>) -> Result<Receipt, String> {
    let destination = Destination::new(
        receiver_origin(),
        option_env!("MEOWCAL_FEEDBACK_RECIPIENT").unwrap_or_default(),
    )?;
    let (id, category, title, payload) = tokio::task::spawn_blocking(move || {
        let (req, data) = payload::decode(&bytes)?;
        let payload = payload::build(&req, data, &destination.recipient)?;
        Ok::<_, String>((
            req.request_id,
            req.category,
            req.public_report.title,
            payload,
        ))
    })
    .await
    .map_err(|_| "FEEDBACK_ENCRYPTION")??;
    let mut receipt = upload(destination.endpoint, id, &category, payload).await?;
    receipt.saved_to_history = history::record(window, receipt.issue_number, title, category)
        .await
        .is_ok();
    Ok(receipt)
}

#[cfg(test)]
#[path = "feedback_send_tests.rs"]
mod tests;
