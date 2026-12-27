//! The main window sends only frozen preview data to a build-owned destination.
use crate::feedback::outbox::{Outbox, Report};
use crate::feedback::{history, valid_category, valid_title};
use age::x25519::Recipient;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request};
use uuid::Uuid;
mod payload;
mod upload;
pub(crate) use payload::valid_name;
use upload::{upload, upload_timeout, Receipt, SendError, PENDING};

const INVALID: &str = "FEEDBACK_REJECTED";
const CONFIG: &str = "FEEDBACK_NOT_CONFIGURED";
const LARGE: &str = "FEEDBACK_TOO_LARGE";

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

fn destination() -> Result<Destination, String> {
    Destination::new(
        receiver_origin(),
        option_env!("MEOWCAL_FEEDBACK_RECIPIENT").unwrap_or_default(),
    )
}

#[tauri::command]
pub async fn feedback_send(
    window: tauri::WebviewWindow,
    request: Request<'_>,
) -> Result<Receipt, SendError> {
    crate::feedback::require_main(&window)?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(INVALID.into());
    };
    if bytes.len() > payload::IPC_LIMIT {
        return Err(LARGE.into());
    }
    deliver(&window, bytes.clone()).await
}

async fn deliver(window: &tauri::WebviewWindow, bytes: Vec<u8>) -> Result<Receipt, SendError> {
    let destination = destination()?;
    let outbox = Outbox::of(window);
    let kept = outbox.clone();
    let report = tokio::task::spawn_blocking(move || {
        let (req, data) = payload::decode(&bytes)?;
        let payload = payload::build(&req, data, &destination.recipient)?;
        let report = Report::new(
            req.request_id,
            req.category,
            req.public_report.title,
            payload,
        );
        // Without its copy, the report is still posted while the app runs.
        kept.keep(report.id, &report);
        Ok::<_, String>(report)
    })
    .await
    .map_err(|_| "FEEDBACK_ENCRYPTION")??;
    let timeout = upload_timeout(report.payload.len());
    let result = upload(destination.endpoint, &report, timeout).await;
    settle(&outbox, report.id, &result).await;
    save_receipt(window, report, result?).await
}

/// Try a report again that was confirmed before the app closed.
#[tauri::command]
pub async fn feedback_resume(
    window: tauri::WebviewWindow,
    request_id: Uuid,
) -> Result<Receipt, SendError> {
    crate::feedback::require_main(&window)?;
    let (report, receipt) =
        resume(&Outbox::of(&window), destination()?.endpoint, request_id).await?;
    save_receipt(&window, report, receipt).await
}

async fn resume(outbox: &Outbox, to: Url, id: Uuid) -> Result<(Report, Receipt), SendError> {
    let mut report = outbox.load(id).await.ok_or(INVALID)?;
    let timeout = upload_timeout(report.payload.len());
    let mut result = upload(to.clone(), &report, timeout).await;
    if result.as_ref().is_err_and(SendError::expired) {
        report = outbox.renew(id, report).await.ok_or(PENDING)?;
        result = upload(to, &report, timeout).await;
    }
    settle(outbox, id, &result).await;
    Ok((report, result?))
}

/// The copy goes once the report is posted or refused.
async fn settle(outbox: &Outbox, id: Uuid, result: &Result<Receipt, SendError>) {
    if !result.as_ref().is_err_and(SendError::temporary) {
        outbox.remove(vec![id]).await;
    }
}

async fn save_receipt(
    window: &tauri::WebviewWindow,
    Report {
        title, category, ..
    }: Report,
    mut receipt: Receipt,
) -> Result<Receipt, SendError> {
    receipt.saved_to_history = history::record(window, receipt.issue_number, title, category)
        .await
        .is_ok();
    Ok(receipt)
}

#[cfg(test)]
mod resume_tests;
#[cfg(test)]
#[path = "feedback_send_tests.rs"]
mod tests;
