//! The main window sends only frozen preview data to a build-owned destination.
use crate::feedback::{history, valid_category, valid_title};
use age::x25519::Recipient;
use reqwest::Url;
use serde::{Deserialize, Serialize};
use tauri::ipc::{InvokeBody, Request};
use uuid::Uuid;
mod payload;
mod upload;
pub(crate) use payload::valid_name;
use upload::{upload, upload_timeout, Receipt, SendError};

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
    #[serde(default)]
    resend: Option<Resend>,
}

/// An unconfirmed report from before the app closed. Its public part is sent unchanged,
/// so that the receiver recognizes it. Its diagnostics were never saved.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Resend {
    /// The app version that sent it first.
    version: String,
    /// The encrypted items that its public part counts.
    encrypted: usize,
}

impl Resend {
    fn valid(&self, request: &FeedbackRequest) -> bool {
        let number =
            |part: &str| (1..=4).contains(&part.len()) && part.bytes().all(|b| b.is_ascii_digit());
        self.version.split('.').count() == 3
            && self.version.split('.').all(number)
            && request.material_ids.is_empty()
            && self.encrypted >= request.private_files.len()
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct PublicReport {
    title: String,
    basic: bool,
}

impl FeedbackRequest {
    fn version(&self) -> &str {
        let resend = self.resend.as_ref();
        resend.map_or(env!("CARGO_PKG_VERSION"), |resend| &resend.version)
    }

    fn validate(&self) -> Result<(), String> {
        if !valid_category(&self.category)
            || self.request_id.get_version() != Some(uuid::Version::Random)
            || !valid_title(&self.public_report.title)
            || self.description.trim().is_empty()
            || self.description.trim().chars().count() > 10000
            || self.material_ids.len() > 32
            || self.snapshot_id.len() > 100
            || self.material_ids.iter().any(|s| s.len() > 128)
            || self.resend.as_ref().is_some_and(|r| !r.valid(self))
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
    let destination = Destination::new(
        receiver_origin(),
        option_env!("MEOWCAL_FEEDBACK_RECIPIENT").unwrap_or_default(),
    )?;
    let (req, payload) = tokio::task::spawn_blocking(move || {
        let (req, data) = payload::decode(&bytes)?;
        let payload = payload::build(&req, data, &destination.recipient)?;
        Ok::<_, String>((req, payload))
    })
    .await
    .map_err(|_| "FEEDBACK_ENCRYPTION")??;
    let timeout = upload_timeout(payload.len());
    let mut receipt = upload(destination.endpoint, &req, payload, timeout).await?;
    let (title, category) = (req.public_report.title, req.category);
    receipt.saved_to_history = history::record(window, receipt.issue_number, title, category)
        .await
        .is_ok();
    Ok(receipt)
}

#[cfg(test)]
#[path = "feedback_send_tests.rs"]
mod tests;
