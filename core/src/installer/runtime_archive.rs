use crate::busy_file;
use crate::engine_artifact_io::{file_matches, verify_file};
use crate::engine_manifest::RuntimeArchive;
use std::path::Path;
use tokio::fs;

#[cfg(meowcal_bundled_runtime)]
pub(super) const BUNDLED: Option<&[u8]> =
    Some(include_bytes!(env!("MEOWCAL_BUNDLED_RUNTIME_ARCHIVE")));
#[cfg(not(meowcal_bundled_runtime))]
pub(super) const BUNDLED: Option<&[u8]> = None;

pub(super) fn bundled() -> Option<&'static [u8]> {
    #[cfg(feature = "setup-drill")]
    if let Some(archive) = crate::setup_drill::bundled_runtime() {
        return Some(archive);
    }
    BUNDLED
}

pub(super) async fn prepare(
    progress: &(dyn Fn(String) + Send + Sync),
    archive: &RuntimeArchive,
    target: &Path,
    bundled: Option<&[u8]>,
) -> Result<(), String> {
    if file_matches(target, archive.size_bytes, &archive.sha256).await? {
        return Ok(());
    }
    let Some(bytes) = bundled else {
        return Err(
            "CORE_ASSETS_UNVERIFIED: this Core was built without its translation runtime; use scripts/build-core.ps1"
                .into(),
        );
    };
    progress("Preparing the bundled translation runtime...".into());
    let part = target.with_extension("bundled.part");
    fs::write(&part, bytes)
        .await
        .map_err(|error| format!("ENGINE_RUNTIME_BUNDLE_WRITE: {error}"))?;
    if let Err(error) = verify_file(&part, archive.size_bytes, &archive.sha256, "RUNTIME").await {
        let _ = fs::remove_file(&part).await;
        return Err(error);
    }
    // This is the archive's copy in storage, never the active runtime directory.
    match busy_file::remove_file(target).await {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => {
            return Err(busy_file::failure("ENGINE_REPLACE_TARGET: Runtime", &error));
        }
        _ => {}
    }
    busy_file::rename(&part, target)
        .await
        .map_err(|error| busy_file::failure("ENGINE_DOWNLOAD_FINALIZE: Runtime", &error))
}

#[cfg(test)]
#[path = "runtime_archive_tests.rs"]
mod tests;
