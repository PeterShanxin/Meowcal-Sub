mod estimate;

use estimate::DownloadEstimate;
use reqwest::Client;
use std::path::Path;
use std::time::{Duration, Instant};
use tokio::fs;
use tokio::io::AsyncWriteExt;

const DOWNLOAD_CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_IDLE_TIMEOUT: Duration = Duration::from_secs(45);
const DOWNLOAD_ATTEMPTS: usize = 3;
const MODEL_STALL_NOTICE: Duration = Duration::from_secs(5);

enum DownloadError {
    Retry(String),
    Stop(String),
}

pub async fn download_file(
    progress: &(dyn Fn(String) + Send + Sync),
    url: &str,
    target: &Path,
    expected_size: Option<u64>,
    label: &str,
) -> Result<(), String> {
    // An optional upgrade sits on the Start path with a working local engine.
    // Keep resumable retries, but give back control promptly on a stalled CDN.
    let (connect, idle) = if label == "Acceleration" {
        (Duration::from_secs(5), Duration::from_secs(10))
    } else {
        (DOWNLOAD_CONNECT_TIMEOUT, DOWNLOAD_IDLE_TIMEOUT)
    };
    let client = download_client(connect, idle)?;
    download_with_client(&client, progress, url, target, expected_size, label).await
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
    label: &str,
) -> Result<(), String> {
    let part = target.with_extension("download.part");
    let mut last_bucket = None;
    for attempt in 1..=DOWNLOAD_ATTEMPTS {
        match download_attempt(
            client,
            progress,
            url,
            &part,
            expected_size,
            label,
            &mut last_bucket,
        )
        .await
        {
            Ok(()) => break,
            Err(DownloadError::Retry(_)) if attempt < DOWNLOAD_ATTEMPTS => {
                if matches!(label, "Model" | "Acceleration") {
                    progress(format!("{label} download reconnecting."));
                }
                tokio::time::sleep(Duration::from_millis(500 * attempt as u64)).await;
            }
            Err(DownloadError::Stop(message) | DownloadError::Retry(message)) => {
                return Err(message)
            }
        }
    }

    if target.exists() {
        fs::remove_file(target)
            .await
            .map_err(|error| format!("ENGINE_REPLACE_TARGET: {label}: {error}"))?;
    }
    fs::rename(&part, target)
        .await
        .map_err(|error| format!("ENGINE_DOWNLOAD_FINALIZE: {label}: {error}"))
}

async fn download_attempt(
    client: &Client,
    progress: &(dyn Fn(String) + Send + Sync),
    url: &str,
    part: &Path,
    expected_size: Option<u64>,
    label: &str,
    last_bucket: &mut Option<u64>,
) -> Result<(), DownloadError> {
    use reqwest::{header, StatusCode};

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

    let mut request = client.get(url);
    if existing > 0 {
        request = request.header(header::RANGE, format!("bytes={existing}-"));
    }
    let mut response = request.send().await.map_err(|error| {
        let message = format!("ENGINE_DOWNLOAD_REQUEST: {label}: {error}");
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
        let message = format!("ENGINE_DOWNLOAD_HTTP: {label}: {status}");
        return Err(
            if status.is_server_error()
                || matches!(
                    status,
                    StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS
                )
            {
                DownloadError::Retry(message)
            } else {
                DownloadError::Stop(message)
            },
        );
    }

    let resumed = status == StatusCode::PARTIAL_CONTENT;
    let total = if resumed {
        let total = resumed_size(&response, existing, expected_size).ok_or_else(|| {
            DownloadError::Stop(format!(
                "ENGINE_DOWNLOAD_RANGE: {label}: unexpected Content-Range"
            ))
        })?;
        Some(total)
    } else {
        if status != StatusCode::OK {
            return Err(DownloadError::Stop(format!(
                "ENGINE_DOWNLOAD_HTTP: {label}: {status}"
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
    let with_estimate = matches!(label, "Model" | "Acceleration");
    let mut estimate = DownloadEstimate::new(written, Instant::now());
    if with_estimate {
        *last_bucket = None;
        report_progress(label, progress, total, written, None, last_bucket, true);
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
                    "ENGINE_DOWNLOAD_STREAM: {label}: {error}"
                )));
            }
        };
        written = written.saturating_add(chunk.len() as u64);
        if total.is_some_and(|total| written > total) {
            return Err(DownloadError::Stop(format!(
                "ENGINE_DOWNLOAD_INCOMPLETE: {label}: received more than the expected size"
            )));
        }
        file.write_all(&chunk).await.map_err(|error| {
            DownloadError::Stop(format!("ENGINE_DOWNLOAD_WRITE: {label}: {error}"))
        })?;
        if with_estimate {
            let now = Instant::now();
            if stalled {
                estimate = DownloadEstimate::new(written, now);
                *last_bucket = None;
            }
            let sampled = estimate.sample(written, now);
            report_progress(
                label,
                progress,
                total,
                written,
                estimate.remaining_seconds(total, written),
                last_bucket,
                stalled || sampled,
            );
        } else if let Some(total) = total.filter(|total| *total > 0) {
            let percent = written.saturating_mul(100) / total;
            if *last_bucket != Some(percent / 5) {
                progress(format!("{label}: {percent}%"));
                *last_bucket = Some(percent / 5);
            }
        }
    }
    file.flush()
        .await
        .map_err(|error| DownloadError::Stop(format!("ENGINE_DOWNLOAD_FLUSH: {label}: {error}")))?;
    if let Some(total) = total.filter(|&total| written != total) {
        return Err(DownloadError::Retry(format!(
            "ENGINE_DOWNLOAD_INCOMPLETE: {label}: expected {total} bytes, received {written}"
        )));
    }
    Ok(())
}

fn report_progress(
    label: &str,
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
            let line = match eta {
                Some(seconds) => format!("{label}: {percent}% (ETA: {seconds}s)"),
                None => format!("{label}: {percent}%"),
            };
            progress(line);
            *last_bucket = Some(bucket);
        }
    } else if force && last_bucket.is_none() {
        progress("Downloading Tencent HY-MT...".into());
        *last_bucket = Some(0);
    }
}

fn resumed_size(response: &reqwest::Response, offset: u64, expected: Option<u64>) -> Option<u64> {
    if offset == 0 {
        return None;
    }
    let value = response
        .headers()
        .get(reqwest::header::CONTENT_RANGE)?
        .to_str()
        .ok()?;
    let (range, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = range.split_once('-')?;
    let (start, end, total) = (
        start.parse::<u64>().ok()?,
        end.parse::<u64>().ok()?,
        total.parse::<u64>().ok()?,
    );
    if start != offset
        || end < start
        || end.checked_add(1)? != total
        || expected.is_some_and(|size| size != total)
    {
        return None;
    }
    if response
        .content_length()
        .is_some_and(|length| length != total - start)
    {
        return None;
    }
    Some(total)
}
