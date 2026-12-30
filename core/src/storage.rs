#[path = "storage_runtime.rs"]
mod runtime_tree;

pub(crate) use self::runtime_tree::verify_tree_members;
use self::runtime_tree::RuntimeTree;
use crate::engine_artifact_io::file_matches;
use crate::engine_import_sources::{import_candidates, link_candidate, promote_import};
use crate::engine_manifest::EngineManifest;
use crate::hy_mt_runtime::HyMtInstallPaths;
use crate::packaged_runtime::{self, PackagedRuntime};
use crate::protocol::CORE_VERSION;
use crate::storage_partitions::CLIENTS;
use fs2::FileExt;
use std::fs::{File, OpenOptions};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;

pub fn resolve_root(client: &str, profile: &str, base: Option<&Path>) -> Result<PathBuf, String> {
    if !CLIENTS.contains(&client) {
        return Err("INVALID_CLIENT".into());
    }
    if !matches!(profile, "production" | "development") {
        return Err("INVALID_PROFILE".into());
    }
    let base = match base {
        Some(path) => path.to_owned(),
        None => PathBuf::from(std::env::var_os("LOCALAPPDATA").ok_or("CORE_STORAGE_UNAVAILABLE")?)
            .join("Meowcal")
            .join("Core"),
    };
    validate_absolute(&base)?;
    Ok(base
        .join(client)
        .join(profile)
        .join(CORE_VERSION)
        .join(std::env::consts::ARCH))
}

pub fn validate_absolute(path: &Path) -> Result<(), String> {
    if !path.is_absolute()
        || path
            .components()
            .any(|part| matches!(part, Component::ParentDir))
    {
        return Err("CORE_STORAGE_PATH: expected an absolute path without parent traversal".into());
    }
    Ok(())
}

/// Held for every runtime's full lifetime; installation requires exclusive access.
pub struct Lease(File);

impl Lease {
    pub async fn acquire(root: &Path, exclusive: bool, budget: Duration) -> Result<Self, String> {
        let root = root.to_owned();
        let file = tokio::task::spawn_blocking(move || Self::open(&root))
            .await
            .map_err(|e| format!("CORE_LOCK_TASK: {e}"))??;
        let deadline = tokio::time::Instant::now() + budget;
        loop {
            match Self::lock(&file, exclusive) {
                Ok(()) => return Ok(Self(file)),
                Err(e)
                    if e.starts_with("CORE_ASSETS_BUSY:")
                        && tokio::time::Instant::now() < deadline => {}
                Err(e) => return Err(e),
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    #[cfg(feature = "ppocr")]
    pub(crate) fn try_acquire(root: &Path, exclusive: bool) -> Result<Self, String> {
        let file = Self::open(root)?;
        Self::lock(&file, exclusive)?;
        Ok(Self(file))
    }

    fn open(root: &Path) -> Result<File, String> {
        std::fs::create_dir_all(root).map_err(|error| format!("CORE_STORAGE_CREATE: {error}"))?;
        OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join("assets.lock"))
            .map_err(|error| format!("CORE_LOCK_OPEN: {error}"))
    }

    fn lock(file: &File, exclusive: bool) -> Result<(), String> {
        let result = if exclusive {
            FileExt::try_lock_exclusive(file)
        } else {
            FileExt::try_lock_shared(file)
        };
        match result {
            Ok(()) => Ok(()),
            Err(error)
                if error.kind() == std::io::ErrorKind::WouldBlock
                    || error.raw_os_error() == fs2::lock_contended_error().raw_os_error() =>
            {
                Err("CORE_ASSETS_BUSY: another Core process is using the installation".into())
            }
            Err(error) => Err(format!("CORE_LOCK_FAILED: {error}")),
        }
    }
}

impl Drop for Lease {
    fn drop(&mut self) {
        let _ = FileExt::unlock(&self.0);
    }
}

pub async fn verify(paths: &HyMtInstallPaths, manifest: &EngineManifest) -> Result<(), String> {
    let runtime = inspect_runtime(paths, manifest).await?;
    let artifact = &manifest.model.artifact;
    // Missing, truncated or extra runtime files must fail before the model
    // read. Finish both content checks under the lease and preserve runtime
    // error precedence when both components are damaged.
    let verified = if cfg!(all(windows, target_arch = "x86_64"))
        && crate::engine_launch::available_cores() > 1
    {
        use std::sync::atomic::{AtomicBool, Ordering};
        use std::sync::Arc;

        let invalid = Arc::new(AtomicBool::new(false));
        let stop = Arc::clone(&invalid);
        let tree = async {
            let result = verify_contents(runtime).await;
            if result.is_err() {
                invalid.store(true, Ordering::Relaxed);
            }
            result
        };
        let model = crate::engine_artifact_io::file_matches_until_cancelled(
            &paths.model,
            artifact.size_bytes,
            &artifact.sha256,
            move || stop.load(Ordering::Relaxed),
        );
        let (tree, model) = tokio::join!(tree, model);
        tree?;
        model?
    } else {
        verify_contents(runtime).await?;
        file_matches(&paths.model, artifact.size_bytes, &artifact.sha256).await?
    };
    if !verified {
        return Err("CORE_ASSETS_UNVERIFIED: install or repair is required".into());
    }
    Ok(())
}

pub async fn verify_runtime(
    paths: &HyMtInstallPaths,
    manifest: &EngineManifest,
) -> Result<(), String> {
    verify_contents(inspect_runtime(paths, manifest).await?).await
}

/// Where the engine's files are, with their names and sizes already checked.
enum InspectedRuntime {
    Unpacked(RuntimeTree),
    Packaged(&'static PackagedRuntime),
}

async fn inspect_runtime(
    paths: &HyMtInstallPaths,
    manifest: &EngineManifest,
) -> Result<InspectedRuntime, String> {
    if let Some(packaged) = packaged_runtime::current() {
        packaged.check_members()?;
        return Ok(InspectedRuntime::Packaged(packaged));
    }
    let runtime = manifest
        .runtime_for_current_arch()
        .map_err(|error| error.to_string())?;
    for (path, size, hash) in [
        (
            &paths.runtime_archive,
            runtime.archive.size_bytes,
            runtime.archive.sha256.as_str(),
        ),
        (
            &paths.executable,
            runtime.executable.size_bytes,
            runtime.executable.sha256.as_str(),
        ),
    ] {
        if !file_matches(path, size, hash).await? {
            return Err("CORE_ASSETS_UNVERIFIED: install or repair is required".into());
        }
    }
    let archive = paths.runtime_archive.clone();
    let directory = paths.runtime_dir.clone();
    tokio::task::spawn_blocking(move || RuntimeTree::inspect(&archive, &directory))
        .await
        .map_err(|error| format!("CORE_VERIFY_TASK: {error}"))?
        .map(InspectedRuntime::Unpacked)
}

async fn verify_contents(runtime: InspectedRuntime) -> Result<(), String> {
    tokio::task::spawn_blocking(move || match runtime {
        InspectedRuntime::Unpacked(tree) => tree.verify(),
        InspectedRuntime::Packaged(packaged) => packaged.verify(),
    })
    .await
    .map_err(|error| format!("CORE_VERIFY_TASK: {error}"))?
}

/// Import only authenticated archives and models. DLL directories are never adopted.
/// The caller holds the exclusive asset lease, including during staging cleanup.
pub async fn import_legacy(
    paths: &HyMtInstallPaths,
    roots: &[PathBuf],
    manifest: &EngineManifest,
    require_complete: bool,
) -> Result<(), String> {
    crate::engine_install_transaction::recover_pending_asset(&paths.runtime_dir).await?;
    crate::engine_install_transaction::recover_pending_asset(&paths.model).await?;
    cleanup_staging(paths, manifest).await?;
    let runtime = manifest
        .runtime_for_current_arch()
        .map_err(|error| error.to_string())?;
    for root in roots {
        validate_absolute(root)?;
    }
    let candidates = {
        let (paths, roots, manifest, runtime) = (
            paths.clone(),
            roots.to_vec(),
            manifest.clone(),
            runtime.clone(),
        );
        tokio::task::spawn_blocking(move || import_candidates(&paths, &roots, &manifest, &runtime))
            .await
            .map_err(|error| format!("CORE_IMPORT_TASK: {error}"))?
    };
    // A Store package already holds the runtime, so only the model is imported.
    let packaged = packaged_runtime::current().is_some();
    let mut archive = None;
    let mut model = None;
    // Another Core's reclaim removes a partition only under its exclusive
    // lease, so a shared lease keeps each chosen source in place until staged.
    let mut source_leases = Vec::new();
    for candidate in candidates {
        let lease = if candidate.core_owned && candidate.paths.root != paths.root {
            match Lease::acquire(&candidate.paths.root, false, Duration::ZERO).await {
                Ok(lease) => Some(lease),
                Err(error) if error.starts_with("CORE_ASSETS_BUSY") => continue,
                Err(error) => return Err(error),
            }
        } else {
            None
        };
        let selected = (archive.is_some(), model.is_some());
        if !packaged
            && archive.is_none()
            && file_matches(
                &candidate.paths.runtime_archive,
                runtime.archive.size_bytes,
                &runtime.archive.sha256,
            )
            .await?
        {
            archive = Some((
                candidate.paths.runtime_archive.clone(),
                candidate.core_owned,
            ));
        }
        if model.is_none()
            && file_matches(
                &candidate.paths.model,
                manifest.model.artifact.size_bytes,
                &manifest.model.artifact.sha256,
            )
            .await?
        {
            model = Some((candidate.paths.model, candidate.core_owned));
        }
        if (archive.is_some(), model.is_some()) != selected {
            source_leases.extend(lease);
        }
        if (packaged || archive.is_some()) && model.is_some() {
            break;
        }
    }
    // An earlier Core's archive can differ from the one that this Core carries.
    let has_runtime = archive.is_some() || crate::installer::carries_runtime();
    if require_complete && (!has_runtime || model.is_none()) {
        return Err("CORE_ASSETS_UNVERIFIED: verified local archive and model are required; run install or repair".into());
    }
    let imports = [
        archive.map(|source| {
            (
                source,
                &paths.runtime_archive,
                runtime.archive.size_bytes,
                &runtime.archive.sha256,
            )
        }),
        model.map(|source| {
            (
                source,
                &paths.model,
                manifest.model.artifact.size_bytes,
                &manifest.model.artifact.sha256,
            )
        }),
    ];
    let mut disk_checked = false;
    for ((source, core_owned), target, size, hash) in imports.into_iter().flatten() {
        if source == *target {
            continue;
        }
        let linked = core_owned && link_candidate(&source, target).await;
        if !linked && !disk_checked {
            crate::engine_preflight::run(
                &paths.root,
                &manifest.requirements,
                manifest.requirements.minimum_free_disk_bytes,
            )
            .await?;
            disk_checked = true;
        }
        promote_import(&source, target, size, hash, linked).await?;
    }
    Ok(())
}

async fn cleanup_staging(
    paths: &HyMtInstallPaths,
    manifest: &EngineManifest,
) -> Result<(), String> {
    let mut staging = vec![
        paths.runtime_archive.with_extension("import-part"),
        paths.model.with_extension("import-part"),
    ];
    for asset in [&paths.runtime_dir, &paths.model] {
        let mut candidate = asset.as_os_str().to_owned();
        candidate.push(".candidate");
        staging.push(PathBuf::from(candidate));
    }
    for path in staging {
        if path == paths.root || !path.starts_with(&paths.root) {
            return Err("CORE_STAGING_PATH_INVALID".into());
        }
        // A complete model candidate means setup stopped after the download.
        // The installer verifies and reuses it.
        if path.parent() == Some(&paths.model_dir)
            && path.extension().is_some_and(|kind| kind == "candidate")
            && path
                .metadata()
                .is_ok_and(|file| file.len() == manifest.model.artifact.size_bytes)
        {
            continue;
        }
        crate::engine_install_transaction::reset_candidate(&path).await?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "storage_tests.rs"]
mod tests;
