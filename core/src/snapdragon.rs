//! Optional signed Hexagon runtime. Only the explicit online installation owns downloads.
use crate::engine_artifact_io::{download_file, file_matches, file_matches_blocking};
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

pub(super) async fn executable(paths: &HyMtInstallPaths) -> Option<PathBuf> {
    if crate::hy_mt_runtime::cpu_locked()
        || !device::present()
        || cooling_down(paths)
        || !crate::engine_gpu_gate::accelerator_headroom()
    {
        return None;
    }
    let dir = directory(paths);
    tokio::task::spawn_blocking(move || {
        verified(&dir, &packages())
            .ok()
            .filter(|v| *v)
            .map(|_| dir.join("llama-server.exe"))
    })
    .await
    .ok()
    .flatten()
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
        }
    }
}

pub(super) async fn install(
    paths: &HyMtInstallPaths,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<(), String> {
    if crate::hy_mt_runtime::cpu_locked() || !device::present() {
        return Ok(());
    }
    let dir = directory(paths);
    recover_pending_asset(&dir).await?;
    let check = dir.clone();
    let valid = tokio::task::spawn_blocking(move || verified(&check, &packages()))
        .await
        .map_err(|e| e.to_string())??;
    if !valid && !adopt(paths, sources(paths)).await? {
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
        let file_progress = |line: String| {
            if let Some(value) = line.strip_prefix("Acceleration: ") {
                progress(format!(
                    "Acceleration {}/{}: {value}",
                    index + 1,
                    archives.len()
                ));
            } else {
                progress(line);
            }
        };
        let archive = dir.join("package.zip");
        progress("Downloading the optional Snapdragon translation runtime...".into());
        download_file(
            &file_progress,
            &package.url,
            &archive,
            Some(package.size),
            "Acceleration",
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
mod tests {
    use super::*;

    #[test]
    fn pinned_archives_produce_one_flat_runtime() {
        let mut files = std::collections::HashSet::new();
        for source in packages() {
            assert!(source.url.starts_with("https://github.com/"));
            assert!(source.size > 0 && source.sha256.len() == 64);
            for file in source.files {
                let name = Path::new(&file.name);
                assert_eq!(
                    name.file_name().and_then(|p| p.to_str()),
                    Some(file.name.as_str())
                );
                assert!(file.size > 0 && file.sha256.len() == 64);
                assert!(files.insert(file.name.to_ascii_lowercase()));
            }
        }
        for name in [
            "llama-server.exe",
            "ggml-hexagon.dll",
            "libggml-htp.cat",
            "libggml-htp-v73.so",
        ] {
            assert!(files.contains(name));
        }
    }

    #[test]
    fn unsigned_neighbors_and_same_size_modifications_invalidate_the_worker() {
        let dir = std::env::temp_dir().join(format!(
            "meowcal-snapdragon-inventory-{}",
            std::process::id()
        ));
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("NOTICE.txt"), NOTICE).unwrap();
        let dll = dir.join("ggml.dll");
        fs::write(&dll, b"known").unwrap();
        let packages = [Package {
            url: String::new(),
            size: 0,
            sha256: String::new(),
            prefix: String::new(),
            files: vec![Member {
                name: "ggml.dll".into(),
                size: 5,
                sha256: crate::sha256::digest_file_hex(&dll).unwrap(),
            }],
        }];
        assert!(verified(&dir, &packages).unwrap());
        let extra = dir.join("ggml-new.dll");
        fs::write(&extra, b"extra").unwrap();
        assert!(!verified(&dir, &packages).unwrap());
        fs::remove_file(extra).unwrap();
        fs::write(&dll, b"other").unwrap();
        assert!(!verified(&dir, &packages).unwrap());
        fs::remove_file(dll).unwrap();
        assert!(!verified(&dir, &packages).unwrap());
        fs::remove_file(dir.join("NOTICE.txt")).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    #[cfg(all(windows, target_arch = "aarch64"))]
    #[ignore = "requires the qualified Snapdragon X1E80100 and 30.0.215.0 NPU driver"]
    fn qualified_windows_device_reports_a_started_npu() {
        assert!(device::present());
    }
}
