//! Failures that name the download, its source and the cause.
use reqwest::Url;
use std::error::Error;
use std::io::ErrorKind;

pub(super) enum DownloadError {
    Retry(String),
    Unavailable(String),
    Stop(String),
}

impl DownloadError {
    pub(super) fn message(self) -> String {
        match self {
            Self::Retry(message) | Self::Unavailable(message) | Self::Stop(message) => message,
        }
    }

    pub(super) fn request(artifact: &Artifact, error: reqwest::Error) -> Self {
        // A redirect or a malformed address fails the same way every time.
        let permanent = error.is_builder() || error.is_redirect();
        let name = artifact.answered_by(None);
        let message = format!("ENGINE_DOWNLOAD_REQUEST: {name}: {}", causes(error));
        if permanent {
            Self::Unavailable(message)
        } else {
            Self::Retry(message)
        }
    }

    pub(super) fn stream(artifact: &str, error: reqwest::Error) -> Self {
        Self::Retry(format!(
            "ENGINE_DOWNLOAD_STREAM: {artifact}: {}",
            causes(error)
        ))
    }

    /// A partial file that could not be written; `code` names the operation.
    pub(super) fn file(code: &str, label: &str, error: std::io::Error) -> Self {
        Self::Stop(if error.kind() == ErrorKind::StorageFull {
            format!("ENGINE_DISK_SPACE: {label}: the drive is full")
        } else {
            format!("{code}: {label}: {error}")
        })
    }
}

/// A download and its configured host.
pub(super) struct Artifact {
    label: &'static str,
    host: String,
}

impl Artifact {
    pub(super) fn new(label: &'static str, url: &str) -> Self {
        let host = Url::parse(url)
            .ok()
            .and_then(|url| url.host_str().map(str::to_owned))
            .unwrap_or_else(|| "unknown".into());
        Self { label, host }
    }

    /// The name for a message, with the host that answered when a redirect led
    /// to another one. Never the address, which can carry a signature.
    pub(super) fn answered_by(&self, url: Option<&Url>) -> String {
        let Self { label, host } = self;
        match url.and_then(Url::host_str) {
            Some(answered) if answered != host => {
                format!("{label} from {host} (redirected to {answered})")
            }
            _ => format!("{label} from {host}"),
        }
    }
}

/// `reqwest` says only "error sending request"; its sources hold the reason,
/// such as a failed name lookup, a refused connection or a rejected certificate.
fn causes(error: reqwest::Error) -> String {
    let error = error.without_url();
    let mut text = error.to_string();
    let mut source = error.source();
    while let Some(cause) = source {
        let cause_text = cause.to_string();
        if !text.ends_with(&cause_text) {
            text.push_str(": ");
            text.push_str(&cause_text);
        }
        source = cause.source();
    }
    text
}
