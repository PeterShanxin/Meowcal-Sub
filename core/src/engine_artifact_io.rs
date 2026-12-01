use crate::engine_manifest::{DownloadArtifact, InstalledExecutable};
use crate::sha256::digest_file_hex;
use reqwest::Client;
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tokio::fs;
use tokio::io::AsyncWriteExt;

pub async fn file_matches(
    path: &Path,
    expected_size: u64,
    expected_hash: &str,
) -> Result<bool, String> {
    if path
        .metadata()
        .map(|metadata| metadata.len() != expected_size)
        .unwrap_or(true)
    {
        return Ok(false);
    }
    let owned_path = path.to_path_buf();
    let digest = tokio::task::spawn_blocking(move || digest_file_hex(&owned_path))
        .await
        .map_err(|error| format!("ENGINE_VERIFY_TASK: {error}"))??;
    Ok(digest.eq_ignore_ascii_case(expected_hash))
}

/// `file_matches` for synchronous recovery and legacy-adoption callers.
pub fn file_matches_blocking(path: &Path, expected_size: u64, expected_hash: &str) -> bool {
    if path
        .metadata()
        .map(|metadata| metadata.len() != expected_size)
        .unwrap_or(true)
    {
        return false;
    }
    digest_file_hex(path)
        .map(|digest| digest.eq_ignore_ascii_case(expected_hash))
        .unwrap_or(false)
}

pub async fn verify_download(
    path: &Path,
    artifact: &DownloadArtifact,
    label: &str,
) -> Result<(), String> {
    verify_file(path, artifact.size_bytes, &artifact.sha256, label).await
}

pub async fn verify_executable(
    path: &Path,
    executable: &InstalledExecutable,
) -> Result<(), String> {
    verify_file(
        path,
        executable.size_bytes,
        &executable.sha256,
        "RUNTIME_EXECUTABLE",
    )
    .await
}

async fn verify_file(
    path: &Path,
    expected_size: u64,
    expected_hash: &str,
    artifact: &str,
) -> Result<(), String> {
    if file_matches(path, expected_size, expected_hash).await? {
        Ok(())
    } else {
        Err(format!(
            "ENGINE_{artifact}_INTEGRITY_MISMATCH: retry Install / Repair"
        ))
    }
}

const DOWNLOAD_CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_IDLE_TIMEOUT: Duration = Duration::from_secs(45);
const DOWNLOAD_ATTEMPTS: usize = 3;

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
    let client = download_client(DOWNLOAD_CONNECT_TIMEOUT, DOWNLOAD_IDLE_TIMEOUT)?;
    download_with_client(&client, progress, url, target, expected_size, label).await
}

fn download_client(connect: Duration, idle: Duration) -> Result<Client, String> {
    // Limit inactivity, not the total time for a multi-gigabyte file.
    Client::builder()
        .user_agent(concat!("Meowcal-Core/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(connect)
        .read_timeout(idle)
        .build()
        .map_err(|error| format!("ENGINE_DOWNLOAD_CLIENT: {error}"))
}

async fn download_with_client(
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
    loop {
        let next = response.chunk().await;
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
        if let Some(total) = total.filter(|total| *total > 0) {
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

/// Unpack a downloaded archive while preserving a useful failure reason.
pub async fn extract_zip(archive: &Path, destination: &Path) -> Result<(), String> {
    let archive = archive.to_path_buf();
    let destination = destination.to_path_buf();
    tokio::task::spawn_blocking(move || extract_zip_blocking(&archive, &destination))
        .await
        .map_err(|error| format!("ENGINE_EXTRACT_TASK: {error}"))?
}

/// The entry's path below the extraction root, or `None` when it could leave it.
/// zip's `enclosed_name` drops a leading root or drive prefix (`/x`, `C:x`)
/// rather than rejecting it, so those names are refused here.
pub(crate) fn enclosed_archive_path<R: std::io::Read>(
    entry: &zip::read::ZipFile<'_, R>,
) -> Option<PathBuf> {
    let name = entry.name().ok()?;
    let name = name.as_bytes();
    let rooted = matches!(name.first(), Some(b'/' | b'\\'));
    let drive = name.len() >= 2 && name[0].is_ascii_alphabetic() && name[1] == b':';
    if rooted || drive {
        return None;
    }
    entry.enclosed_name()
}

fn extract_zip_blocking(archive: &Path, destination: &Path) -> Result<(), String> {
    let failure = |reason: String| {
        format!(
            "ENGINE_EXTRACT_FAILED: extracting {} into {}: {reason}",
            archive.display(),
            destination.display()
        )
    };
    let file = std::fs::File::open(archive)
        .map_err(|error| failure(format!("could not open archive: {error}")))?;
    let mut zip =
        zip::ZipArchive::new(file).map_err(|error| failure(format!("invalid archive: {error}")))?;
    std::fs::create_dir_all(destination)
        .map_err(|error| failure(format!("could not create destination: {error}")))?;
    let mut archive_names = std::collections::HashSet::new();

    for index in 0..zip.len() {
        let mut entry = zip
            .by_index(index)
            .map_err(|error| failure(format!("could not read entry {index}: {error}")))?;
        let name = entry
            .name()
            .map_err(|error| failure(format!("invalid archive path for entry {index}: {error}")))?
            .into_owned();
        let relative = enclosed_archive_path(&entry)
            .ok_or_else(|| failure(format!("unsafe archive path: {name}")))?;
        let normalized = relative
            .components()
            .filter_map(|component| match component {
                Component::Normal(part) => Some(part.to_string_lossy().to_lowercase()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("/");
        if !archive_names.insert(normalized) {
            return Err(failure(format!("duplicate archive path: {name}")));
        }
        if entry
            .unix_mode()
            .is_some_and(|mode| mode & 0o170000 == 0o120000)
        {
            return Err(failure(format!("symbolic links are not supported: {name}")));
        }
        let output_path = destination.join(&relative);
        if entry.is_dir() {
            std::fs::create_dir_all(&output_path).map_err(|error| {
                failure(format!(
                    "could not create directory {}: {error}",
                    relative.display()
                ))
            })?;
            continue;
        }
        if let Some(parent) = output_path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| {
                failure(format!(
                    "could not create parent for {}: {error}",
                    relative.display()
                ))
            })?;
        }
        let mut output = std::fs::File::create(&output_path).map_err(|error| {
            failure(format!("could not create {}: {error}", relative.display()))
        })?;
        std::io::copy(&mut entry, &mut output)
            .map_err(|error| failure(format!("could not write {}: {error}", relative.display())))?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "engine_artifact_io_tests.rs"]
mod tests;
