//! The main window sends only frozen preview data to a build-owned destination.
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
        let known = matches!(
            self.category.as_str(),
            "translation" | "ocr" | "subtitles" | "error" | "suggestion" | "other"
        );
        if !known
            || self.request_id.get_version() != Some(uuid::Version::Random)
            || self.public_report.title.trim().is_empty()
            || self.public_report.title.trim().chars().count() > 120
            || self.public_report.title.chars().any(char::is_control)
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

async fn upload(
    endpoint: Url,
    req_id: Uuid,
    category: &str,
    payload: Vec<u8>,
) -> Result<Receipt, String> {
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(40))
        .build()
        .map_err(|_| OFFLINE)?;
    let mut res = client
        .post(endpoint)
        .header("content-type", "application/octet-stream")
        .header("x-report-id", req_id.to_string())
        .header("x-app-version", env!("CARGO_PKG_VERSION"))
        .header("x-report-type", category)
        .body(payload)
        .send()
        .await
        .map_err(|_| OFFLINE)?;
    match res.status() {
        StatusCode::OK | StatusCode::CREATED => {}
        StatusCode::TOO_MANY_REQUESTS => return Err("FEEDBACK_RATE_LIMITED".into()),
        StatusCode::PAYLOAD_TOO_LARGE => return Err(LARGE.into()),
        status if status.is_server_error() || status == StatusCode::ACCEPTED => {
            return Err(PENDING.into())
        }
        _ => return Err(INVALID.into()),
    }
    let mut body = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| OFFLINE)? {
        if body.len() + chunk.len() > 1024 {
            return Err(PENDING.into());
        }
        body.extend_from_slice(&chunk);
    }
    let receipt: Receipt = serde_json::from_slice(&body).map_err(|_| PENDING)?;
    if !(1..=9_007_199_254_740_991).contains(&receipt.issue_number) {
        return Err(PENDING.into());
    }
    Ok(receipt)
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
    deliver(bytes.clone()).await
}

async fn deliver(bytes: Vec<u8>) -> Result<Receipt, String> {
    let destination = Destination::new(
        option_env!("MEOWCAL_FEEDBACK_URL").unwrap_or_default(),
        option_env!("MEOWCAL_FEEDBACK_RECIPIENT").unwrap_or_default(),
    )?;
    let (id, category, payload) = tokio::task::spawn_blocking(move || {
        let (req, data) = payload::decode(&bytes)?;
        let payload = payload::build(&req, data, &destination.recipient)?;
        Ok::<_, String>((req.request_id, req.category, payload))
    })
    .await
    .map_err(|_| "FEEDBACK_ENCRYPTION")??;
    upload(destination.endpoint, id, &category, payload).await
}

#[cfg(test)]
#[path = "feedback_send_tests.rs"]
mod tests;
