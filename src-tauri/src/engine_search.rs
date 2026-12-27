//! Bounded, local-only discovery. A scan has no authority to change Core or settings.
use super::{folder, partitions, EngineManifest, HyMtInstallPaths, StorageRoots};
use meowcal_core::{engine_artifact_io::file_matches, storage};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

pub(super) const LIMIT: Duration = Duration::from_secs(25);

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
    pub base: Option<PathBuf>,
    pub model: Option<PathBuf>,
    pub archive: Option<PathBuf>,
    pub missing_drive: Option<char>,
}

impl Found {
    // Poll only the files counted in the download size. Installation hashes them again.
    pub fn still_present(&self) -> bool {
        if self.model.is_none() && self.archive.is_none() {
            return true;
        }
        let Ok(manifest) = EngineManifest::shipped() else {
            return false;
        };
        let Ok(runtime) = manifest.runtime_for_current_arch() else {
            return false;
        };
        let sized = |path: PathBuf, bytes| {
            local(&path)
                && path
                    .metadata()
                    .is_ok_and(|file| file.is_file() && file.len() == bytes)
        };
        let paths = |root: &PathBuf| HyMtInstallPaths::from_cache_root(root, &manifest, runtime);
        self.model
            .as_ref()
            .is_none_or(|root| sized(paths(root).model, manifest.model.artifact.size_bytes))
            && self
                .archive
                .as_ref()
                .is_none_or(|root| sized(paths(root).runtime_archive, runtime.archive.size_bytes))
    }

    pub fn roots(&self) -> StorageRoots {
        let mut sources = Vec::new();
        for root in self.model.iter().chain(&self.archive) {
            if !sources.contains(root) {
                sources.push(root.clone());
            }
        }
        (self.base.clone(), sources)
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

pub(super) fn local(path: &Path) -> bool {
    #[cfg(windows)]
    {
        let Some(drive) = letter(path) else {
            return false;
        };
        if fixed_drives(connected() & (1 << (drive as u8 - b'A'))).is_empty() {
            return false;
        }
    }
    plain(path)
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
    pub fn connected(&self) -> bool {
        self.fixed.contains(&self.volume)
    }

    fn bases(&self, deadline: Instant) -> Vec<PathBuf> {
        let mut bases = Vec::new();
        if self.connected() {
            bases.push(self.old.clone());
            if let Some(parent) = self.old.parent().filter(|p| plain(p)) {
                bases.push(parent.to_owned());
                // Only the immediate neighbours of the old folder. No recursive walk.
                if let Ok(entries) = std::fs::read_dir(parent) {
                    let mut neighbours = Vec::new();
                    for entry in entries.flatten() {
                        if Instant::now() >= deadline {
                            break;
                        }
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
        if let (Ok(relative), Some(name)) =
            (self.old.strip_prefix(&self.volume), self.old.file_name())
        {
            for drive in &self.fixed {
                if drive != &self.volume {
                    bases.push(drive.join(relative));
                    bases.push(drive.join(name));
                }
            }
        }
        bases
    }

    fn layouts(&self, base: &Path) -> Vec<PathBuf> {
        if !self.fixed.iter().any(|root| base.starts_with(root)) || !plain(base) || !base.is_dir() {
            return vec![];
        }
        let Ok(current) = storage::resolve_root("sub1", self.profile, Some(base)) else {
            return vec![];
        };
        let mut roots = vec![];
        if meowcal_core::storage_partitions::CLIENTS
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

    pub async fn scan(self, manifest: &EngineManifest) -> Result<Found, String> {
        let runtime = manifest
            .runtime_for_current_arch()
            .map_err(|e| e.to_string())?;
        let mut found = Found {
            missing_drive: (!self.connected()).then(|| letter(&self.old)).flatten(),
            ..Found::default()
        };
        let deadline = Instant::now() + LIMIT;
        let (places, bases) = tokio::task::spawn_blocking(move || {
            let bases = self.bases(deadline);
            (self, bases)
        })
        .await
        .map_err(|e| e.to_string())?;
        let mut seen = std::collections::HashSet::new();
        let mut defaults = Found::default();
        let places = std::sync::Arc::new(places);
        for base in bases {
            if !seen.insert(base.clone()) {
                continue;
            }
            let p = places.clone();
            let (base, roots) = tokio::task::spawn_blocking(move || {
                let roots = p.layouts(&base);
                (base, roots)
            })
            .await
            .map_err(|e| e.to_string())?;
            for root in roots {
                let paths = HyMtInstallPaths::from_cache_root(root, manifest, runtime);
                let Some(paths) = tokio::task::spawn_blocking(move || {
                    (plain(&paths.model)
                        && plain(&paths.runtime_archive)
                        && plain(&paths.executable)
                        && (paths.model.is_file() || paths.runtime_archive.is_file()))
                    .then_some(paths)
                })
                .await
                .map_err(|e| e.to_string())?
                else {
                    continue;
                };
                let model = &manifest.model.artifact;
                let archive = &runtime.archive;
                let valid_model = file_matches(&paths.model, model.size_bytes, &model.sha256)
                    .await
                    .unwrap_or(false);
                let valid_archive =
                    file_matches(&paths.runtime_archive, archive.size_bytes, &archive.sha256)
                        .await
                        .unwrap_or(false);
                let default = base == places.default || base == places.cache;
                if valid_model
                    && valid_archive
                    && storage::verify_runtime(&paths, manifest).await.is_ok()
                    && folder::writable(&paths).await.is_ok()
                {
                    let target = if default {
                        places.default.clone()
                    } else {
                        base
                    };
                    found.base = Some(target);
                    found.model = Some(paths.root.clone());
                    found.archive = Some(paths.root);
                    return Ok(found);
                }
                if valid_model {
                    found.model.get_or_insert(paths.root.clone());
                }
                if valid_archive {
                    found.archive.get_or_insert(paths.root.clone());
                }
                if default {
                    if valid_model {
                        defaults.model = Some(paths.root.clone());
                    }
                    if valid_archive {
                        defaults.archive = Some(paths.root);
                    }
                    if defaults.model.is_some() && defaults.archive.is_some() {
                        defaults.base = Some(places.default.clone());
                        return Ok(defaults);
                    }
                }
            }
        }
        Ok(found)
    }
}
