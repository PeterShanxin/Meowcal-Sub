use crate::busy_file;
use crate::engine_artifact_io::{download_file, file_matches, verify_download, ArtifactKind};
use crate::engine_manifest::DownloadArtifact;
use std::path::Path;
use tokio::fs;

#[cfg(meowcal_bundled_runtime)]
pub(super) const BUNDLED: Option<&[u8]> =
    Some(include_bytes!(env!("MEOWCAL_BUNDLED_RUNTIME_ARCHIVE")));
#[cfg(not(meowcal_bundled_runtime))]
pub(super) const BUNDLED: Option<&[u8]> = None;

pub(super) async fn prepare(
    progress: &(dyn Fn(String) + Send + Sync),
    archive: &DownloadArtifact,
    target: &Path,
    bundled: Option<&[u8]>,
    allow_download: bool,
) -> Result<(), String> {
    if file_matches(target, archive.size_bytes, &archive.sha256).await? {
        return Ok(());
    }
    if let Some(bytes) = bundled {
        progress("Preparing the bundled translation runtime...".into());
        let part = target.with_extension("bundled.part");
        fs::write(&part, bytes)
            .await
            .map_err(|error| format!("ENGINE_RUNTIME_BUNDLE_WRITE: {error}"))?;
        if let Err(error) = verify_download(&part, archive, "RUNTIME").await {
            let _ = fs::remove_file(&part).await;
            return Err(error);
        }
        // This is the download cache, never the active runtime directory.
        match busy_file::remove_file(target).await {
            Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
                return Err(busy_file::failure("ENGINE_REPLACE_TARGET: Runtime", &error));
            }
            _ => {}
        }
        return busy_file::rename(&part, target)
            .await
            .map_err(|error| busy_file::failure("ENGINE_DOWNLOAD_FINALIZE: Runtime", &error));
    }
    if !allow_download {
        return Err(
            "CORE_ASSETS_UNVERIFIED: runtime archive is unavailable; install or repair is required"
                .into(),
        );
    }
    progress("Downloading the translation runtime...".into());
    download_file(
        progress,
        &archive.url,
        target,
        Some(archive.size_bytes),
        ArtifactKind::Runtime,
    )
    .await?;
    verify_download(target, archive, "RUNTIME").await
}

#[cfg(test)]
#[path = "runtime_archive_tests.rs"]
mod tests;
