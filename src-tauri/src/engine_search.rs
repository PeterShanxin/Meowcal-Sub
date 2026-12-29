//! Bounded, local-only discovery. A scan has no authority to change Core or settings.
use super::{partitions, EngineManifest, HyMtInstallPaths, StorageRoots};
use meowcal_core::{engine_artifact_io::file_matches_blocking, storage};
use std::path::{Path, PathBuf};

pub(super) struct Places {
    pub old: PathBuf,
    pub volume: PathBuf,
    pub fixed: Vec<PathBuf>,
    pub default: PathBuf,
    pub cache: PathBuf,
    pub profile: &'static str,
}

#[derive(Clone, Default)]
pub(super) struct Found {
    pub complete: Vec<StorageRoots>,
    pub destination: Option<PathBuf>,
    pub model: Option<PathBuf>,
    pub archive: Option<PathBuf>,
    pub missing_drive: Option<char>,
    pub seen: Vec<FileState>,
}

#[derive(Clone, PartialEq)]
pub(super) struct FileState(PathBuf, Option<(u64, std::time::SystemTime)>);
impl FileState {
    fn read(path: &Path) -> Self {
        Self(
            path.into(),
            path.metadata()
                .ok()
                .and_then(|m| Some((m.len(), m.modified().ok()?))),
        )
    }
    pub fn changed(&self) -> bool {
        Self::read(&self.0) != *self
    }
}

impl Found {
    pub fn roots(&self) -> StorageRoots {
        self.imports(self.destination.clone())
    }

    fn imports(&self, base: Option<PathBuf>) -> StorageRoots {
        let mut sources: Vec<_> = self.model.iter().chain(&self.archive).cloned().collect();
        sources.dedup();
        sources.retain(|root| {
            crate::engine_config::core_storage_base(root)
                .is_none_or(|owner| Some(owner) != base.as_deref())
        });
        (base, sources)
    }
}

pub(super) fn letter(path: &Path) -> Option<char> {
    use std::path::{Component, Prefix};
    let Component::Prefix(prefix) = path.components().next()? else {
        return None;
    };
    match prefix.kind() {
        Prefix::Disk(c) | Prefix::VerbatimDisk(c) => Some(c as char),
        _ => None,
    }
}

#[cfg(windows)]
pub(super) fn connected() -> u32 {
    unsafe { windows::Win32::Storage::FileSystem::GetLogicalDrives() }
}

#[cfg(windows)]
pub(super) fn local_device(device: &str) -> bool {
    device.starts_with(r"\Device\HarddiskVolume")
        || device
            .strip_prefix(r"\??\")
            .is_some_and(|path| letter(Path::new(path)).is_some())
}

#[cfg(windows)]
pub(super) fn fixed_drives(mask: u32) -> Vec<PathBuf> {
    use windows::core::HSTRING;
    use windows::Win32::Storage::FileSystem::{GetDriveTypeW, QueryDosDeviceW};
    (b'A'..=b'Z')
        .filter(|c| mask & (1 << (c - b'A')) != 0)
        .filter_map(|c| {
            let name = format!("{}:", c as char);
            let mut buffer = [0; 1024];
            let n = unsafe { QueryDosDeviceW(&HSTRING::from(&name), Some(&mut buffer)) };
            let device = String::from_utf16_lossy(&buffer[..n as usize]);
            // Exclude mapped shares before asking the filesystem anything.
            if !local_device(&device) {
                return None;
            }
            if let Some(path) = device.strip_prefix(r"\??\") {
                let source = format!("{}:", letter(Path::new(path))?);
                let n = unsafe { QueryDosDeviceW(&HSTRING::from(source), Some(&mut buffer)) };
                if !String::from_utf16_lossy(&buffer[..n as usize])
                    .starts_with(r"\Device\HarddiskVolume")
                {
                    return None;
                }
            }
            let root = format!("{name}\\");
            (unsafe { GetDriveTypeW(&HSTRING::from(&root)) } == 3).then(|| PathBuf::from(root))
        })
        .collect()
}

#[cfg(not(windows))]
pub(super) fn connected() -> u32 {
    1
}
#[cfg(not(windows))]
pub(super) fn fixed_drives(_: u32) -> Vec<PathBuf> {
    vec![PathBuf::from("/")]
}

// Opening an existing directory with create permission does not write a probe.
pub(super) fn writable(root: &Path) -> bool {
    let Some(parent) = root
        .ancestors()
        .find(|path| !matches!(path.try_exists(), Ok(false)))
    else {
        return false;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        use windows::Win32::Storage::FileSystem::{
            FILE_ADD_FILE, FILE_ADD_SUBDIRECTORY, FILE_FLAG_BACKUP_SEMANTICS,
        };
        std::fs::OpenOptions::new()
            .access_mode(FILE_ADD_FILE.0 | FILE_ADD_SUBDIRECTORY.0)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0)
            .open(parent)
            .is_ok()
            && parent.is_dir()
    }
    #[cfg(not(windows))]
    parent
        .metadata()
        .is_ok_and(|m| m.is_dir() && !m.permissions().readonly())
}

// Core's Lease::acquire creates the lock file. Discovery may only open an existing one.
fn read_lock(root: &Path) -> std::io::Result<Option<std::fs::File>> {
    match std::fs::File::open(root.join("assets.lock")) {
        Ok(file) => {
            file.try_lock_shared()?;
            Ok(Some(file))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

pub(super) async fn remembered(
    root: PathBuf,
    path: PathBuf,
    artifact: &meowcal_core::engine_manifest::DownloadArtifact,
) -> Option<PathBuf> {
    let (size, hash) = (artifact.size_bytes, artifact.sha256.clone());
    // A cancelled caller can return while this read finishes with its lock.
    tokio::task::spawn_blocking(move || {
        let _lock = read_lock(&root).ok()??;
        file_matches_blocking(&path, size, &hash).then_some(root)
    })
    .await
    .ok()?
}

// Check from the volume down so even the next metadata call cannot follow a junction.
pub(super) fn plain(path: &Path) -> bool {
    let mut current = PathBuf::new();
    if storage::validate_absolute(path).is_err() {
        return false;
    }
    for part in path.components() {
        current.push(part);
        if !matches!(part, std::path::Component::Normal(_)) {
            continue;
        }
        match current.symlink_metadata() {
            Ok(meta) => {
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    if meta.file_attributes() & 0x400 != 0 {
                        return false;
                    }
                }
                if meta.is_symlink() {
                    return false;
                }
            }
            Err(error) => return error.kind() == std::io::ErrorKind::NotFound,
        }
    }
    true
}

impl Places {
    pub(super) fn bases(&self) -> Vec<PathBuf> {
        let mut bases = vec![self.old.clone()];
        if self.fixed.contains(&self.volume) {
            if let Some(parent) = self.old.parent().filter(|p| plain(p)) {
                bases.push(parent.to_owned());
                // Only the immediate neighbours of the old folder. No recursive walk.
                if let Ok(entries) = std::fs::read_dir(parent) {
                    let mut neighbours = Vec::new();
                    for entry in entries.flatten() {
                        if entry.file_type().is_ok_and(|kind| kind.is_dir())
                            && entry.path() != self.old
                        {
                            neighbours.push(entry.path());
                        }
                    }
                    neighbours.sort();
                    bases.extend(neighbours);
                }
            }
        }
        bases.extend([self.default.clone(), self.cache.clone()]);
        if let Ok(relative) = self.old.strip_prefix(&self.volume) {
            for drive in &self.fixed {
                if drive != &self.volume {
                    bases.push(drive.join(relative));
                    if let Some(name) = self.old.file_name() {
                        bases.push(drive.join(name));
                    }
                }
            }
        }
        bases
    }

    fn layouts(&self, base: &Path) -> Vec<PathBuf> {
        let saved = base == self.old;
        if (!saved && (!self.fixed.iter().any(|root| base.starts_with(root)) || !plain(base)))
            || !base.is_dir()
        {
            return vec![];
        }
        let Ok(current) = storage::resolve_root("sub1", self.profile, Some(base)) else {
            return vec![];
        };
        let mut roots = vec![];
        if saved
            || meowcal_core::storage_partitions::CLIENTS
                .iter()
                .all(|client| plain(&base.join(client).join(self.profile)))
                && plain(&base.join(self.profile))
        {
            roots.extend(partitions(&current));
        }
        roots.push(base.join("meowcal-sub"));
        if base == self.cache {
            roots.push(base.to_owned());
        }
        roots
    }

    #[cfg(test)]
    pub async fn scan(self, manifest: &EngineManifest) -> Result<Found, String> {
        let manifest = manifest.clone();
        tokio::task::spawn_blocking(move || self.find(&manifest, || false))
            .await
            .unwrap()
    }

    pub fn find(
        self,
        manifest: &EngineManifest,
        mut stopped: impl FnMut() -> bool,
    ) -> Result<Found, String> {
        let mut check = || (!stopped()).then_some(()).ok_or("ENGINE_REPAIR_CANCELLED");
        let runtime = manifest
            .runtime_for_current_arch()
            .map_err(|e| e.to_string())?;
        let mut found = Found::default();
        found.seen.push(FileState::read(&self.old));
        let mut defaults = Found::default();
        let mut seen = std::collections::HashSet::new();
        for base in self.bases() {
            check()?;
            if !seen.insert(base.clone()) {
                continue;
            }
            let default = base == self.default || base == self.cache;
            for root in self.layouts(&base) {
                let paths = HyMtInstallPaths::from_cache_root(&root, manifest, runtime);
                let files = [&paths.model, &paths.runtime_archive, &paths.executable];
                if base == self.old {
                    found.seen.extend(files.map(|p| FileState::read(p)));
                } else if !plain(&root.join("assets.lock")) || !files.iter().all(|p| plain(p)) {
                    continue;
                }
                if !paths.model.is_file() && !paths.runtime_archive.is_file() {
                    continue;
                }
                let Ok(_lease) = read_lock(&root) else {
                    continue;
                };
                let model = &manifest.model.artifact;
                let archive = &runtime.archive;
                check()?;
                let has_model =
                    file_matches_blocking(&paths.model, model.size_bytes, &model.sha256);
                check()?;
                // A Store package holds the runtime, so its storage has no archive.
                let has_archive = meowcal_core::packaged_runtime::current().is_some()
                    || file_matches_blocking(
                        &paths.runtime_archive,
                        archive.size_bytes,
                        &archive.sha256,
                    );
                if has_model {
                    found.model.get_or_insert(root.clone());
                }
                if has_archive {
                    found.archive.get_or_insert(root.clone());
                }
                check()?;
                let target = if default {
                    if has_model {
                        defaults.model = Some(root.clone());
                    }
                    if has_archive {
                        defaults.archive = Some(root);
                    }
                    if defaults.model.is_none() || defaults.archive.is_none() {
                        continue;
                    }
                    defaults.imports(Some(self.default.clone()))
                } else {
                    if !has_model
                        || !has_archive
                        || tokio::runtime::Handle::current()
                            .block_on(storage::verify_runtime(&paths, manifest))
                            .is_err()
                    {
                        continue;
                    }
                    super::storage_for(base.clone(), root)
                };
                if !found.complete.contains(&target) {
                    found.complete.push(target);
                }
            }
        }
        check()?;
        let connected = self.volume.is_dir();
        found.missing_drive = (!connected).then(|| letter(&self.old)).flatten();
        found.destination = Some(
            if connected
                && self.old != self.cache
                && storage::resolve_root("sub1", self.profile, Some(&self.old))
                    .is_ok_and(|root| writable(&root))
            {
                self.old
            } else {
                self.default
            },
        );
        Ok(found)
    }
}
