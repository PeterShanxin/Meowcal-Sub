//! Optional signed Hexagon runtime. Only the explicit online installation owns downloads.
use crate::engine_artifact_io::{download_file, file_matches, file_matches_blocking, ArtifactKind};
use crate::engine_install_transaction::{promote_assets, recover_pending_asset, reset_candidate};
use crate::hy_mt_paths::HyMtInstallPaths;
use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

#[path = "snapdragon_device.rs"]
pub(crate) mod device;

// Bump with either archive or the device qualification. Keep fallback assets independent.
pub(crate) const DIRECTORY: &str = "hexagon-b12948-geniex-0.12.1-v73";
const NOTICE: &[u8] = include_bytes!("../../licenses/snapdragon/NOTICE.txt");

static REJECTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
const COOLDOWN: Duration = Duration::from_secs(15 * 60);

#[derive(Clone, Deserialize)]
struct Package {
    url: String,
    size: u64,
    sha256: String,
    prefix: String,
    files: Vec<Member>,
}

#[derive(Clone, Deserialize)]
struct Member {
    name: String,
    size: u64,
    sha256: String,
}

pub(crate) fn download_bytes() -> u64 {
    packages().iter().map(|p| p.size).sum()
}

fn packages() -> Vec<Package> {
    // Exercise normal extraction and integrity checks with the drill's local archive.
    #[cfg(feature = "setup-drill")]
    if crate::setup_drill::engine_mode() == "stall-calibration" {
        let manifest = crate::setup_drill::manifest().expect("drill manifest");
        let runtime = manifest.runtime_for_current_arch().expect("drill runtime");
        return vec![Package {
            url: runtime.archive.url.clone(),
            size: runtime.archive.size_bytes,
            sha256: runtime.archive.sha256.clone(),
            prefix: String::new(),
            files: vec![Member {
                name: runtime.executable.relative_path.clone(),
                size: runtime.executable.size_bytes,
                sha256: runtime.executable.sha256.clone(),
            }],
        }];
    }
    serde_json::from_str(include_str!("../config/snapdragon-htp.v1.json"))
        .expect("checked-in Snapdragon package pins")
}

pub(crate) fn directory(paths: &HyMtInstallPaths) -> PathBuf {
    paths.root.join("runtime").join(DIRECTORY)
}

pub(super) fn quarantine(paths: &HyMtInstallPaths) {
    use std::io::ErrorKind;
    use std::sync::atomic::Ordering;
    REJECTED.store(true, Ordering::Relaxed);
    let mark = cooldown_path(paths);
    // Unlink a previous marker before creating the empty file. Never truncate a
    // file reached through a link. The process latch also covers read-only media.
    let result = match fs::remove_file(&mark) {
        Ok(()) => fs::File::create_new(mark),
        Err(error) if error.kind() == ErrorKind::NotFound => fs::File::create_new(mark),
        Err(error) => Err(error),
    };
    if let Err(error) = result {
        if error.kind() != ErrorKind::AlreadyExists {
            tracing::warn!("Could not persist NPU cooldown: {error}");
        }
    }
}

fn cooldown_path(paths: &HyMtInstallPaths) -> PathBuf {
    directory(paths).with_file_name(format!("{DIRECTORY}.failed"))
}

pub(super) fn cooling_down(paths: &HyMtInstallPaths) -> bool {
    REJECTED.load(std::sync::atomic::Ordering::Relaxed)
        || fs::symlink_metadata(cooldown_path(paths))
            .and_then(|m| m.modified())
            .is_ok_and(|time| time.elapsed().unwrap_or_default() < COOLDOWN)
}

fn regular(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes()
            & windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT.0
            != 0
        {
            return false;
        }
    }
    !metadata.is_symlink()
}

fn verified(dir: &Path, packages: &[Package]) -> Result<bool, String> {
    if !fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir() && regular(&m)) {
        return Ok(false);
    }
    let notice = dir.join("NOTICE.txt");
    if !fs::symlink_metadata(&notice)
        .is_ok_and(|m| m.is_file() && regular(&m) && m.len() == NOTICE.len() as u64)
        || fs::read(&notice).ok().as_deref() != Some(NOTICE)
    {
        return Ok(false);
    }
    let mut names = std::collections::HashMap::new();
    for member in packages.iter().flat_map(|p| &p.files) {
        names.insert(member.name.as_str(), member);
    }
    // Reject extra libraries as well as changed ones: ggml discovers backends in this directory.
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path == notice {
            continue;
        }
        let Some(member) = path
            .file_name()
            .and_then(|s| s.to_str())
            .and_then(|s| names.remove(s))
        else {
            return Ok(false);
        };
        if !fs::symlink_metadata(&path).is_ok_and(|m| m.is_file() && regular(&m))
            || !file_matches_blocking(&path, member.size, &member.sha256)
        {
            return Ok(false);
        }
    }
    Ok(names.is_empty())
}

/// Bytes the next online install downloads for the NPU runtime on this PC,
/// or `None` where that install skips it. Setup lists it with its size.
pub(crate) async fn pending_download(paths: &HyMtInstallPaths) -> Option<u64> {
    if crate::hy_mt_runtime::cpu_locked() || !device::present() {
        return None;
    }
    let installed =
        installed_integrity(paths).await.ok().flatten() == Some(true) || available_offline(paths);
    Some(if installed { 0 } else { download_bytes() })
}

pub(super) async fn installed_integrity(paths: &HyMtInstallPaths) -> Result<Option<bool>, String> {
    let dir = directory(paths);
    if !dir.try_exists().map_err(|error| error.to_string())? {
        return Ok(None);
    }
    tokio::task::spawn_blocking(move || verified(&dir, &packages()).map(Some))
        .await
        .map_err(|error| error.to_string())?
}

pub(super) async fn executable(paths: &HyMtInstallPaths) -> Option<PathBuf> {
    if crate::hy_mt_runtime::cpu_locked()
        || !device::present()
        || cooling_down(paths)
        || !crate::engine_gpu_gate::accelerator_headroom()
    {
        return None;
    }
    installed_integrity(paths)
        .await
        .ok()
        .flatten()
        .filter(|valid| *valid)
        .map(|_| directory(paths).join("llama-server.exe"))
}

// Only fixed plain filenames in the embedded inventory are written. None of the
// QAIRT plugin, unrelated executables, OpenMP runtime or other DSP generations are extracted.
fn unpack(archive: &Path, target: &Path, package: &Package) -> Result<(), String> {
    let file = fs::File::open(archive).map_err(|e| e.to_string())?;
    let mut zip = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    for member in &package.files {
        let mut entry = zip
            .by_name(&format!("{}{}", package.prefix, member.name))
            .map_err(|e| e.to_string())?;
        if entry.size() != member.size
            || Path::new(&member.name).file_name().and_then(|n| n.to_str())
                != Some(member.name.as_str())
        {
            return Err("Invalid Snapdragon archive member".into());
        }
        let mut file =
            fs::File::create_new(target.join(&member.name)).map_err(|e| e.to_string())?;
        std::io::copy(&mut entry, &mut file).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn sources(paths: &HyMtInstallPaths) -> Vec<PathBuf> {
    let siblings = crate::storage_partitions::sibling_partitions(&paths.root);
    siblings
        .own
        .into_iter()
        .chain(siblings.shared)
        .filter(|root| root.join("runtime").join(DIRECTORY).is_dir())
        .collect()
}

/// An earlier Core version or the other consumer kept a complete copy, so the
/// next start adopts it offline (`import_offline`) and nothing needs a download.
/// Sizes only, like the base asset check: adoption still verifies every digest
/// and an explicit download falls back to the network if that fails.
pub(crate) fn available_offline(paths: &HyMtInstallPaths) -> bool {
    !ADOPTION_FAILED.load(std::sync::atomic::Ordering::Relaxed)
        && copy_available(paths, &packages())
}

// Set when an offline import ran and left no runtime, so the download is offered again.
static ADOPTION_FAILED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn copy_available(paths: &HyMtInstallPaths, packages: &[Package]) -> bool {
    sources(paths).iter().any(|root| {
        let dir = root.join("runtime").join(DIRECTORY);
        packages.iter().flat_map(|p| &p.files).all(|file| {
            fs::symlink_metadata(dir.join(&file.name))
                .is_ok_and(|m| m.is_file() && regular(&m) && m.len() == file.size)
        })
    })
}

// A new Core version or second consumer can adopt the already reviewed files offline.
// Never wait on a sibling holding an install lease: two concurrent upgrades may each own one.
async fn adopt(paths: &HyMtInstallPaths, siblings: Vec<PathBuf>) -> Result<bool, String> {
    let dir = directory(paths);
    let pins = packages();
    for root in siblings {
        let Ok(_source_lease) = crate::storage::Lease::acquire(&root, false, Duration::ZERO).await
        else {
            continue;
        };
        let source = root.join("runtime").join(DIRECTORY);
        let check = source.clone();
        if !tokio::task::spawn_blocking(move || verified(&check, &packages()))
            .await
            .map_err(|e| e.to_string())??
        {
            continue;
        }
        let candidate = dir.with_file_name(format!("{DIRECTORY}.candidate"));
        reset_candidate(&candidate).await?;
        for file in pins.iter().flat_map(|p| &p.files) {
            let from = source.join(&file.name);
            let to = candidate.join(&file.name);
            let linked = crate::engine_import_sources::link_candidate(&from, &to).await;
            crate::engine_import_sources::promote_import(
                &from,
                &to,
                file.size,
                &file.sha256,
                linked,
            )
            .await?;
        }
        tokio::fs::write(candidate.join("NOTICE.txt"), NOTICE)
            .await
            .map_err(|e| e.to_string())?;
        promote_assets(&[(candidate, dir)]).await?.commit().await?;
        return Ok(true);
    }
    Ok(false)
}

pub(super) async fn restore_from_sibling(paths: &HyMtInstallPaths) -> Result<bool, String> {
    adopt(paths, sources(paths)).await
}

pub(super) async fn import_offline(paths: &HyMtInstallPaths) {
    if crate::hy_mt_runtime::cpu_locked() || !device::present() || directory(paths).exists() {
        return;
    }
    let siblings = sources(paths);
    if siblings.is_empty() {
        return;
    }
    if let Ok(_lease) = crate::storage::Lease::acquire(&paths.root, true, Duration::ZERO).await {
        if !directory(paths).exists() {
            if let Err(error) = adopt(paths, siblings).await {
                tracing::warn!("Optional offline Snapdragon import failed: {error}");
            }
            if !directory(paths).exists() {
                ADOPTION_FAILED.store(true, std::sync::atomic::Ordering::Relaxed);
            }
        }
    }
}

pub(super) async fn install(
    paths: &HyMtInstallPaths,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<(), String> {
    #[cfg(feature = "setup-drill")]
    if crate::setup_drill::engine_mode() == "stall-install" {
        progress("Acceleration 2/2: 100%".into());
        return std::future::pending().await;
    }
    if crate::hy_mt_runtime::cpu_locked() {
        eprintln!("Optional Snapdragon runtime skipped: translation is locked to CPU");
        return Ok(());
    }
    let Some(identity) = device::identity() else {
        eprintln!("Optional Snapdragon runtime skipped: no qualified Snapdragon X1 NPU found");
        return Ok(());
    };
    eprintln!("Optional Snapdragon runtime: qualified NPU {identity}");
    let dir = directory(paths);
    recover_pending_asset(&dir).await?;
    let valid = installed_integrity(paths).await? == Some(true);
    if !valid && !restore_from_sibling(paths).await? {
        let staging = dir.with_file_name(format!("{DIRECTORY}.candidate"));
        reset_candidate(&staging).await?;
        tokio::fs::create_dir(&staging)
            .await
            .map_err(|e| e.to_string())?;
        let result = stage(&staging, progress).await;
        if let Err(error) = result {
            reset_candidate(&staging).await?;
            return Err(error);
        }
        promote_assets(&[(staging, dir.clone())])
            .await?
            .commit()
            .await?;
    }
    eprintln!("Optional Snapdragon runtime ready: {DIRECTORY}");
    REJECTED.store(false, std::sync::atomic::Ordering::Relaxed);
    let mark = cooldown_path(paths);
    if mark.exists() {
        tokio::fs::remove_file(mark)
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

async fn stage(dir: &Path, progress: &(dyn Fn(String) + Send + Sync)) -> Result<(), String> {
    let archives = packages();
    for (index, package) in archives.iter().enumerate() {
        let archive = dir.join("package.zip");
        progress("Downloading the optional Snapdragon translation runtime...".into());
        download_file(
            progress,
            &package.url,
            &archive,
            Some(package.size),
            ArtifactKind::Acceleration {
                part: index + 1,
                total: archives.len(),
            },
        )
        .await?;
        if !file_matches(&archive, package.size, &package.sha256).await? {
            return Err("Snapdragon runtime archive digest mismatch".into());
        }
        let target = dir.to_owned();
        let source = archive.clone();
        let package = package.clone();
        tokio::task::spawn_blocking(move || unpack(&source, &target, &package))
            .await
            .map_err(|e| e.to_string())??;
        tokio::fs::remove_file(&archive)
            .await
            .map_err(|e| e.to_string())?;
    }
    tokio::fs::write(dir.join("NOTICE.txt"), NOTICE)
        .await
        .map_err(|e| e.to_string())?;
    let target = dir.to_owned();
    if !tokio::task::spawn_blocking(move || verified(&target, &packages()))
        .await
        .map_err(|e| e.to_string())??
    {
        return Err("Snapdragon runtime inventory mismatch".into());
    }
    Ok(())
}

#[cfg(test)]
#[path = "snapdragon_tests.rs"]
mod tests;
