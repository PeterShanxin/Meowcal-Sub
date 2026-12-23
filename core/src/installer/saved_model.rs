//! What an unfinished setup leaves on disk for the next attempt.
use crate::engine_artifact_io::file_matches_reporting_activity;
use crate::engine_install_transaction::reset_candidate;
use crate::engine_manifest::{DownloadArtifact, EngineManifest};
use crate::hy_mt_paths::HyMtInstallPaths;
use std::path::Path;

/// Free space the model still needs. Its saved bytes already take theirs, so a
/// retry must not ask for that space again.
pub(super) fn free_disk_needed(manifest: &EngineManifest, paths: &HyMtInstallPaths) -> u64 {
    let saved = saved_bytes(&paths.model).min(manifest.model.artifact.size_bytes);
    manifest
        .requirements
        .minimum_free_disk_bytes
        .saturating_sub(saved)
}

/// The largest partial or complete candidate. Each source keeps its own part,
/// and only one of them becomes the model.
fn saved_bytes(model: &Path) -> u64 {
    let (Some(folder), Some(name)) = (model.parent(), model.file_name()) else {
        return 0;
    };
    let name = name.to_string_lossy();
    let Ok(entries) = std::fs::read_dir(folder) else {
        return 0;
    };
    entries
        .flatten()
        .filter(|entry| {
            let file = entry.file_name();
            let file = file.to_string_lossy();
            file.starts_with(name.as_ref())
                && (file.ends_with(".part") || file.ends_with(".candidate"))
        })
        .filter_map(|entry| entry.metadata().ok())
        .filter(|metadata| metadata.is_file())
        .map(|metadata| metadata.len())
        .max()
        .unwrap_or(0)
}

/// Whether an earlier attempt finished the download and stopped afterwards, for
/// example because the engine did not start. A file that cannot be read or fails
/// the pinned hash is removed, or it would stop every later attempt.
pub(super) async fn reuse_candidate(
    progress: &(dyn Fn(String) + Send + Sync),
    artifact: &DownloadArtifact,
    candidate: &Path,
) -> Result<bool, String> {
    if !candidate.is_file() {
        return Ok(false);
    }
    crate::busy_file::readable(candidate).await?;
    progress("Verifying the HY-MT model...".into());
    let verified =
        file_matches_reporting_activity(candidate, artifact.size_bytes, &artifact.sha256, progress)
            .await
            .unwrap_or_else(|error| {
                tracing::warn!("The saved model could not be read: {error}");
                false
            });
    if !verified {
        reset_candidate(candidate).await?;
    }
    Ok(verified)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saved_model_bytes_reduce_the_free_space_a_retry_needs() {
        let root = std::env::temp_dir().join(format!("meowcal-saved-model-{}", std::process::id()));
        let mut manifest = EngineManifest::shipped().unwrap();
        manifest.model.artifact.size_bytes = 100;
        manifest.requirements.minimum_free_disk_bytes = 300;
        let runtime = manifest.runtime_for_current_arch().unwrap();
        let paths = HyMtInstallPaths::from_cache_root(&root, &manifest, runtime);
        assert_eq!(free_disk_needed(&manifest, &paths), 300);

        std::fs::create_dir_all(&paths.model_dir).unwrap();
        let name = &manifest.model.artifact.file_name;
        for (suffix, bytes) in [("download.part", 40), ("0a.mirror.part", 60), ("other", 90)] {
            let file = paths.model_dir.join(format!("{name}.{suffix}"));
            std::fs::write(file, vec![0; bytes]).unwrap();
        }
        assert_eq!(free_disk_needed(&manifest, &paths), 240);

        let candidate = paths.model_dir.join(format!("{name}.candidate"));
        std::fs::write(candidate, vec![0; 500]).unwrap();
        assert_eq!(free_disk_needed(&manifest, &paths), 200);
        std::fs::remove_dir_all(root).unwrap();
    }
}
