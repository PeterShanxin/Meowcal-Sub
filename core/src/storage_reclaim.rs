use crate::engine_artifact_io::file_matches;
use crate::engine_install_transaction::records_install;
use crate::engine_manifest::EngineManifest;
use crate::hy_mt_runtime::HyMtInstallPaths;
use crate::storage::Lease;
use crate::storage_partitions::sibling_partitions;
use std::path::Path;
use std::time::Duration;

/// Frees disk space held by other Core partitions of the same profile and
/// architecture, once this Core's install is verified and running. Keeps this
/// client's newest other completed install for rollback and removes the rest, then
/// replaces every remaining identical model with a hard link to the current
/// one. A partition another process holds a lease on is left untouched.
pub async fn reclaim(current: &HyMtInstallPaths, manifest: &EngineManifest) {
    #[cfg(feature = "ppocr")]
    if let Err(error) = crate::ocr_packs::prepare(&current.root).await {
        tracing::warn!(
            "Keeping previous Core partitions until recognition packs are carried forward: {error}"
        );
        return;
    }
    let Ok(runtime) = manifest.runtime_for_current_arch() else {
        return;
    };
    let root = current.root.clone();
    let siblings = tokio::task::spawn_blocking(move || sibling_partitions(&root))
        .await
        .unwrap_or_default();
    let mut previous = None;
    for partition in siblings.own {
        match retain_or_remove(&partition, previous.is_none()).await {
            Ok(Retention::Kept) => previous = Some(partition),
            Ok(Retention::Removed) => {
                tracing::info!("Removed Core partition {}", partition.display())
            }
            Ok(Retention::Busy) => {}
            Err(error) => tracing::warn!(
                "Cannot remove Core partition {}: {error}",
                partition.display()
            ),
        }
    }
    for partition in previous.into_iter().chain(siblings.shared) {
        let target = HyMtInstallPaths::from_cache_root(&partition, manifest, runtime);
        if let Err(error) = share_model(&current.model, &target, manifest).await {
            tracing::warn!(
                "Cannot share the model with {}: {error}",
                partition.display()
            );
        }
    }
}

pub fn same_file(left: &Path, right: &Path) -> std::io::Result<bool> {
    Ok(file_id(left)? == file_id(right)?)
}

async fn exclusive_lease(root: &Path) -> Result<Option<Lease>, String> {
    match Lease::acquire(root, true, Duration::ZERO).await {
        Ok(lease) => Ok(Some(lease)),
        Err(error) if error.starts_with("CORE_ASSETS_BUSY") => Ok(None),
        Err(error) => Err(error),
    }
}

enum Retention {
    Kept,
    Removed,
    Busy,
}

/// Decides under the partition's exclusive lease, so an install finishing in
/// another process cannot turn a partition complete after it was judged stale.
async fn retain_or_remove(root: &Path, keep_if_complete: bool) -> Result<Retention, String> {
    let Some(lease) = exclusive_lease(root).await? else {
        return Ok(Retention::Busy);
    };
    #[cfg(feature = "ppocr")]
    if crate::ocr_packs::readers_busy(root)? {
        return Ok(Retention::Busy);
    }
    if keep_if_complete && records_install(root).await {
        return Ok(Retention::Kept);
    }
    let contents = root.to_owned();
    tokio::task::spawn_blocking(move || remove_contents_except_lock(&contents))
        .await
        .map_err(|error| format!("CORE_RECLAIM_TASK: {error}"))?
        .map_err(|error| format!("CORE_RECLAIM_REMOVE: {error}"))?;
    drop(lease);
    tokio::fs::remove_file(root.join("assets.lock"))
        .await
        .map_err(|error| format!("CORE_RECLAIM_LOCK: {error}"))?;
    tokio::fs::remove_dir(root)
        .await
        .map_err(|error| format!("CORE_RECLAIM_REMOVE: {error}"))?;
    // The version directory may still hold another architecture's partition.
    if let Some(version_dir) = root.parent() {
        let _ = tokio::fs::remove_dir(version_dir).await;
    }
    Ok(Retention::Removed)
}

fn remove_contents_except_lock(root: &Path) -> std::io::Result<()> {
    for entry in std::fs::read_dir(root)? {
        let entry = entry?;
        if entry.file_name() == "assets.lock" {
            continue;
        }
        if entry.file_type()?.is_dir() {
            std::fs::remove_dir_all(entry.path())?;
        } else {
            std::fs::remove_file(entry.path())?;
        }
    }
    Ok(())
}

async fn share_model(
    model: &Path,
    target: &HyMtInstallPaths,
    manifest: &EngineManifest,
) -> Result<(), String> {
    let artifact = &manifest.model.artifact;
    let (source, candidate, size) = (model.to_owned(), target.model.clone(), artifact.size_bytes);
    let unshared = tokio::task::spawn_blocking(move || {
        let sized = candidate
            .metadata()
            .is_ok_and(|metadata| metadata.is_file() && metadata.len() == size);
        Ok::<_, std::io::Error>(sized && !same_file(&source, &candidate)?)
    })
    .await
    .map_err(|error| format!("CORE_RECLAIM_TASK: {error}"))?
    .map_err(|error| format!("CORE_SHARE_ID: {error}"))?;
    if !unshared {
        return Ok(());
    }
    // Hash only a partition no process is using, then keep it locked while
    // its file is swapped.
    let Some(_lease) = exclusive_lease(&target.root).await? else {
        return Ok(());
    };
    if !file_matches(&target.model, artifact.size_bytes, &artifact.sha256).await? {
        return Ok(());
    }
    let staged = target.model.with_extension("share-part");
    let _ = tokio::fs::remove_file(&staged).await;
    tokio::fs::hard_link(model, &staged)
        .await
        .map_err(|error| format!("CORE_SHARE_LINK: {error}"))?;
    if let Err(error) = tokio::fs::rename(&staged, &target.model).await {
        let _ = tokio::fs::remove_file(&staged).await;
        return Err(format!("CORE_SHARE_REPLACE: {error}"));
    }
    Ok(())
}

#[cfg(windows)]
fn file_id(path: &Path) -> std::io::Result<(u32, u64)> {
    use std::os::windows::io::AsRawHandle;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::Storage::FileSystem::{
        GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION,
    };
    let file = std::fs::File::open(path)?;
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    // SAFETY: the handle belongs to `file`, which outlives the call.
    unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }
        .map_err(std::io::Error::other)?;
    Ok((
        info.dwVolumeSerialNumber,
        (u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow),
    ))
}

#[cfg(unix)]
fn file_id(path: &Path) -> std::io::Result<(u64, u64)> {
    use std::os::unix::fs::MetadataExt;
    let metadata = std::fs::File::open(path)?.metadata()?;
    Ok((metadata.dev(), metadata.ino()))
}

#[cfg(not(any(windows, unix)))]
fn file_id(_path: &Path) -> std::io::Result<(u32, u64)> {
    Err(std::io::Error::new(
        std::io::ErrorKind::Unsupported,
        "File identity is unsupported on this platform",
    ))
}

#[cfg(test)]
#[path = "storage_reclaim_tests.rs"]
mod tests;
