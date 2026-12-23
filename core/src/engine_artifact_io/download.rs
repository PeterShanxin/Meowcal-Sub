mod range;
use range::resumed_size;
mod estimate;

use crate::setup_drill::limit;
use estimate::DownloadEstimate;
use reqwest::Client;
use std::path::Path;
use std::time::{Duration, Instant};
use tokio::fs;
use tokio::io::AsyncWriteExt;

const DOWNLOAD_CONNECT_TIMEOUT: Duration = limit(Duration::from_secs(20));
const DOWNLOAD_IDLE_TIMEOUT: Duration = limit(Duration::from_secs(45));
const DOWNLOAD_ATTEMPTS: usize = 3;
const MODEL_STALL_NOTICE: Duration = limit(Duration::from_secs(5));

#[derive(Clone, Copy)]
pub(crate) enum ArtifactKind {
    Runtime,
    Model,
    #[cfg(feature = "ppocr")]
    RecognitionPack,
    Acceleration {
        part: usize,
        total: usize,
    },
}

impl ArtifactKind {
    fn timeouts(self) -> (Duration, Duration) {
        // Optional upgrades run on the Start path with a working local engine.
        match self {
            Self::Acceleration { .. } => (Duration::from_secs(5), Duration::from_secs(10)),
            _ => (DOWNLOAD_CONNECT_TIMEOUT, DOWNLOAD_IDLE_TIMEOUT),
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Runtime => "Runtime",
            Self::Model => "Model",
            #[cfg(feature = "ppocr")]
            Self::RecognitionPack => "Recognition pack",
            Self::Acceleration { .. } => "Acceleration",
        }
    }

    fn reports_estimate(self) -> bool {
        !matches!(self, Self::Runtime)
    }

    fn progress_line(self, percent: u64, eta: Option<u64>) -> String {
        let label = self.label();
        let mut line = match self {
            Self::Acceleration { part, total } => format!("{label} {part}/{total}: {percent}%"),
            _ => format!("{label}: {percent}%"),
        };
        if let Some(seconds) = eta {
            line.push_str(&format!(" (ETA: {seconds}s)"));
        }
        line
    }
}

enum DownloadError {
    Retry(String),
    Unavailable(String),
    Stop(String),
}

pub(crate) async fn download_file(
    progress: &(dyn Fn(String) + Send + Sync),
    url: &str,
    target: &Path,
    expected_size: Option<u64>,
    kind: ArtifactKind,
) -> Result<(), String> {
    let (connect, idle) = kind.timeouts();
    let client = download_client(connect, idle)?;
    download_with_client(&client, progress, url, target, expected_size, kind).await
}

pub(super) fn download_client(connect: Duration, idle: Duration) -> Result<Client, String> {
    // Limit inactivity, not the total time for a multi-gigabyte file.
    Client::builder()
        .user_agent(concat!("Meowcal-Core/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(connect)
        .read_timeout(idle)
        .build()
        .map_err(|error| format!("ENGINE_DOWNLOAD_CLIENT: {error}"))
}

pub(super) async fn download_with_client(
    client: &Client,
    progress: &(dyn Fn(String) + Send + Sync),
    url: &str,
    target: &Path,
    expected_size: Option<u64>,
    kind: ArtifactKind,
) -> Result<(), String> {
    let part = target.with_extension("download.part");
    download_part(
        client,
        progress,
        url,
        &part,
        expected_size,
        kind,
        DOWNLOAD_ATTEMPTS,
    )
    .await
    .map_err(DownloadError::message)?;
    finish_download(&part, target, kind).await
}

impl DownloadError {
    fn message(self) -> String {
        match self {
            Self::Retry(message) | Self::Unavailable(message) | Self::Stop(message) => message,
        }
    }
}

mod verified;
pub(crate) use verified::download_verified_model;
#[cfg(feature = "ppocr")]
pub(crate) use verified::{download_verified, VerifiedFile};

async fn download_part(
    client: &Client,
    progress: &(dyn Fn(String) + Send + Sync),
    url: &str,
    part: &Path,
    expected_size: Option<u64>,
    kind: ArtifactKind,
    attempts: usize,
) -> Result<(), DownloadError> {
    let label = kind.label();
    let mut last_bucket = None;
    let mut attempt = 1;
    loop {
        match download_attempt(
            client,
            progress,
            url,
            part,
            expected_size,
            kind,
            &mut last_bucket,
        )
        .await
        {
            Err(DownloadError::Retry(_)) if attempt < attempts => {
                if kind.reports_estimate() {
                    progress(format!("{label} download reconnecting."));
                }
                tokio::time::sleep(Duration::from_millis(500 * attempt as u64)).await;
                attempt += 1;
            }
            result => return result,
        }
    }
}

async fn finish_download(part: &Path, target: &Path, kind: ArtifactKind) -> Result<(), String> {
    let label = kind.label();
    if target.exists() {
        fs::remove_file(target)
            .await
            .map_err(|error| format!("ENGINE_REPLACE_TARGET: {label}: {error}"))?;
    }
    fs::rename(part, target)
        .await
        .map_err(|error| format!("ENGINE_DOWNLOAD_FINALIZE: {label}: {error}"))
}

async fn download_attempt(
    client: &Client,
    progress: &(dyn Fn(String) + Send + Sync),
    url: &str,
    part: &Path,
    expected_size: Option<u64>,
    kind: ArtifactKind,
    last_bucket: &mut Option<u64>,
) -> Result<(), DownloadError> {
    use reqwest::{header, StatusCode};

    let label = kind.label();

    let mut existing = match fs::metadata(part).await {
        Ok(metadata) => metadata.len(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => 0,
        Err(error) => return Err(DownloadError::Stop(format!("ENGINE_PARTIAL_OPEN: {error}"))),
    };
    if expected_size == Some(existing) && existing != 0 {
        // The caller still verifies the complete file against the trusted SHA-256.
        return Ok(());
    }
    if expected_size.is_some_and(|size| existing > size) {
        fs::remove_file(part)
            .await
            .map_err(|error| DownloadError::Stop(format!("ENGINE_PARTIAL_RESET: {error}")))?;
        existing = 0;
    }

    // Only the configured source host is safe to show. Redirects can contain signed URLs.
    let source = reqwest::Url::parse(url).ok();
    let host = source
        .as_ref()
        .and_then(|u| u.host_str())
        .unwrap_or("unknown");
    let mut request = client.get(url);
    if existing > 0 {
        request = request.header(header::RANGE, format!("bytes={existing}-"));
    }
    let mut response = request.send().await.map_err(|error| {
        let error = error.without_url();
        let message = format!("ENGINE_DOWNLOAD_REQUEST: {label} from {host}: {error}");
        if error.is_connect()
            || error.is_timeout()
            || (error.is_request() && !error.is_builder() && !error.is_redirect())
        {
            DownloadError::Retry(message)
        } else {
            DownloadError::Stop(message)
        }
    })?;
    let status = response.status();
    if !status.is_success() {
        let message = format!("ENGINE_DOWNLOAD_HTTP: {label} from {host}: {status}");
        return Err(
            if status.is_server_error()
                || matches!(
                    status,
                    StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS
                )
            {
                DownloadError::Retry(message)
            } else if matches!(
                status,
                StatusCode::FORBIDDEN | StatusCode::NOT_FOUND | StatusCode::GONE
            ) {
                DownloadError::Unavailable(message)
            } else {
                DownloadError::Stop(message)
            },
        );
    }

    let resumed = status == StatusCode::PARTIAL_CONTENT;
    let total = if resumed {
        let total = resumed_size(&response, existing, expected_size).ok_or_else(|| {
            DownloadError::Stop(format!(
                "ENGINE_DOWNLOAD_RANGE: {label} from {host}: unexpected Content-Range"
            ))
        })?;
        Some(total)
    } else {
        if status != StatusCode::OK {
            return Err(DownloadError::Stop(format!(
                "ENGINE_DOWNLOAD_HTTP: {label} from {host}: {status}"
            )));
        }
        if existing > 0 {
            *last_bucket = None;
        }
        existing = 0;
        expected_size.or_else(|| response.content_length())
    };
    let mut file = fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(resumed)
        .truncate(!resumed)
        .open(part)
        .await
        .map_err(|error| DownloadError::Stop(format!("ENGINE_PARTIAL_OPEN: {error}")))?;
    let mut written = existing;
    let with_estimate = kind.reports_estimate();
    let mut estimate = DownloadEstimate::new(written, Instant::now());
    let mut last_activity = None;
    if with_estimate {
        *last_bucket = None;
        report_progress(kind, progress, total, written, None, last_bucket, true);
    }
    loop {
        let mut stalled = false;
        let next = if with_estimate {
            let chunk = response.chunk();
            tokio::pin!(chunk);
            tokio::select! {
                result = &mut chunk => result,
                () = tokio::time::sleep(MODEL_STALL_NOTICE) => {
                    progress(format!("{label} download waiting for data."));
                    stalled = true;
                    chunk.await
                }
            }
        } else {
            response.chunk().await
        };
        let chunk = match next {
            Ok(Some(chunk)) => chunk,
            Ok(None) => break,
            Err(error) => {
                file.flush().await.map_err(|error| {
                    DownloadError::Stop(format!("ENGINE_DOWNLOAD_FLUSH: {label}: {error}"))
                })?;
                return Err(DownloadError::Retry(format!(
                    "ENGINE_DOWNLOAD_STREAM: {label} from {host}: {}",
                    error.without_url()
                )));
            }
        };
        written = written.saturating_add(chunk.len() as u64);
        if total.is_some_and(|total| written > total) {
            return Err(DownloadError::Stop(format!(
                "ENGINE_DOWNLOAD_INCOMPLETE: {label} from {host}: received more than the expected size"
            )));
        }
        file.write_all(&chunk).await.map_err(|error| {
            DownloadError::Stop(format!("ENGINE_DOWNLOAD_WRITE: {label}: {error}"))
        })?;
        let now = Instant::now();
        if !chunk.is_empty()
            && matches!(
                kind,
                ArtifactKind::Model | ArtifactKind::Runtime | ArtifactKind::Acceleration { .. }
            )
            && last_activity.is_none_or(|at| now.duration_since(at) >= Duration::from_secs(2))
        {
            progress(crate::protocol::install_transferred(chunk.len()));
            last_activity = Some(now);
        }
        if with_estimate {
            if stalled {
                estimate = DownloadEstimate::new(written, now);
                *last_bucket = None;
            }
            let sampled = estimate.sample(written, now);
            report_progress(
                kind,
                progress,
                total,
                written,
                estimate.remaining_seconds(total, written),
                last_bucket,
                stalled || sampled,
            );
        } else {
            report_progress(kind, progress, total, written, None, last_bucket, false);
        }
    }
    file.flush()
        .await
        .map_err(|error| DownloadError::Stop(format!("ENGINE_DOWNLOAD_FLUSH: {label}: {error}")))?;
    if let Some(total) = total.filter(|&total| written != total) {
        return Err(DownloadError::Retry(format!(
            "ENGINE_DOWNLOAD_INCOMPLETE: {label} from {host}: expected {total} bytes, received {written}"
        )));
    }
    Ok(())
}

fn report_progress(
    kind: ArtifactKind,
    progress: &(dyn Fn(String) + Send + Sync),
    total: Option<u64>,
    written: u64,
    eta: Option<u64>,
    last_bucket: &mut Option<u64>,
    force: bool,
) {
    if let Some(total) = total.filter(|total| *total > 0) {
        let percent = written.saturating_mul(100) / total;
        let bucket = percent / 5;
        if force || *last_bucket != Some(bucket) {
            let mut line = kind.progress_line(percent, eta);
            if matches!(kind, ArtifactKind::Model) && total >= 1_048_576 {
                line.push_str(&format!(" [bytes:{written}]"));
            }
            progress(line);
            *last_bucket = Some(bucket);
        }
    } else if force && last_bucket.is_none() {
        progress("Downloading Tencent HY-MT...".into());
        *last_bucket = Some(0);
    }
}

#[cfg(test)]
#[path = "download_tests.rs"]
mod tests;
