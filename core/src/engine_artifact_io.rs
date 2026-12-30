mod verify_progress;
pub(crate) use verify_progress::{file_matches_reporting_activity, file_matches_with_progress};

use crate::engine_manifest::{DownloadArtifact, InstalledExecutable};
use crate::sha256::digest_file_hex;
use std::path::{Component, Path, PathBuf};

pub async fn file_matches(
    path: &Path,
    expected_size: u64,
    expected_hash: &str,
) -> Result<bool, String> {
    file_matches_until_cancelled(path, expected_size, expected_hash, || false).await
}

pub(crate) async fn file_matches_until_cancelled(
    path: &Path,
    expected_size: u64,
    expected_hash: &str,
    cancelled: impl Fn() -> bool + Send + 'static,
) -> Result<bool, String> {
    let path = path.to_path_buf();
    let digest = tokio::task::spawn_blocking(move || {
        if path.metadata().map(|metadata| metadata.len()).ok() != Some(expected_size) {
            return Ok(None);
        }
        crate::sha256::digest_file_until_cancelled(&path, cancelled).map(Some)
    })
    .await
    .map_err(|error| format!("ENGINE_VERIFY_TASK: {error}"))??;
    Ok(digest
        .is_some_and(|hash| crate::sha256::encode_hex(&hash).eq_ignore_ascii_case(expected_hash)))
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

/// `verify_download` for install steps whose consumer watches for activity.
pub(crate) async fn verify_download_reporting_activity(
    path: &Path,
    artifact: &DownloadArtifact,
    label: &str,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<(), String> {
    if file_matches_reporting_activity(path, artifact.size_bytes, &artifact.sha256, progress)
        .await?
    {
        Ok(())
    } else {
        Err(integrity_mismatch(label))
    }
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

pub(crate) async fn verify_file(
    path: &Path,
    expected_size: u64,
    expected_hash: &str,
    artifact: &str,
) -> Result<(), String> {
    if file_matches(path, expected_size, expected_hash).await? {
        Ok(())
    } else {
        Err(integrity_mismatch(artifact))
    }
}

fn integrity_mismatch(artifact: &str) -> String {
    format!("ENGINE_{artifact}_INTEGRITY_MISMATCH: retry Install / Repair")
}

mod download;
pub(crate) use download::{download_file, download_verified_model, ArtifactKind};
#[cfg(feature = "ppocr")]
pub(crate) use download::{download_verified, VerifiedFile};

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
        #[cfg(all(unix, feature = "setup-drill"))]
        crate::setup_drill::make_executable(&output_path)
            .map_err(|error| failure(error.to_string()))?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "engine_artifact_io_tests.rs"]
mod tests;
#[cfg(all(test, feature = "ppocr"))]
pub(crate) use tests::local_download_server;
