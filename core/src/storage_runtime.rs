//! Check the complete runtime layout before starting the large model read.
//! The caller holds the installation lease through both content checks.
use crate::engine_artifact_io::enclosed_archive_path;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::path::{Component, Path, PathBuf};

pub(super) struct RuntimeTree {
    zip: zip::ZipArchive<File>,
    directory: PathBuf,
    files: Vec<(usize, PathBuf, u64)>,
}

impl RuntimeTree {
    pub(super) fn inspect(archive: &Path, directory: &Path) -> Result<Self, String> {
        let file = File::open(archive).map_err(|error| format!("CORE_ARCHIVE_OPEN: {error}"))?;
        let mut zip =
            zip::ZipArchive::new(file).map_err(|error| format!("CORE_ARCHIVE_READ: {error}"))?;
        let mut files = Vec::new();
        let mut archive_names = HashSet::new();
        for index in 0..zip.len() {
            let entry = zip
                .by_index(index)
                .map_err(|error| format!("CORE_ARCHIVE_ENTRY: {error}"))?;
            let relative = enclosed_archive_path(&entry).ok_or("CORE_ARCHIVE_UNSAFE_PATH")?;
            let name = relative
                .components()
                .filter_map(|component| match component {
                    Component::Normal(part) => Some(part.to_string_lossy().to_lowercase()),
                    _ => None,
                })
                .collect::<Vec<_>>()
                .join("/");
            if !archive_names.insert(name)
                || entry
                    .unix_mode()
                    .is_some_and(|mode| mode & 0o170000 == 0o120000)
            {
                return Err("CORE_ARCHIVE_UNSAFE_PATH".into());
            }
            if entry.is_dir() {
                continue;
            }
            files.push((index, directory.join(relative), entry.size()));
        }
        let tree = Self {
            zip,
            directory: directory.to_owned(),
            files,
        };
        tree.check_members()?;
        Ok(tree)
    }

    fn check_members(&self) -> Result<(), String> {
        let mut expected = self
            .files
            .iter()
            .map(|(_, path, size)| (path.as_path(), *size))
            .collect();
        verify_tree_members(&self.directory, &mut expected)?;
        if !expected.is_empty() {
            return Err("CORE_RUNTIME_TREE_UNVERIFIED".into());
        }
        Ok(())
    }

    pub(super) fn verify(mut self) -> Result<(), String> {
        for (index, path, _) in &self.files {
            let mut entry = self
                .zip
                .by_index(*index)
                .map_err(|error| format!("CORE_ARCHIVE_ENTRY: {error}"))?;
            let mut actual = File::open(path).map_err(|_| "CORE_RUNTIME_TREE_UNVERIFIED")?;
            if actual.metadata().map_err(|error| error.to_string())?.len() != entry.size()
                || crate::sha256::digest_reader(&mut entry)?
                    != crate::sha256::digest_reader(&mut actual)?
            {
                return Err("CORE_RUNTIME_TREE_UNVERIFIED".into());
            }
        }
        // Preserve the final check for unexpected files or reparse points
        // introduced while content verification was running.
        self.check_members()
    }
}

/// The folder must hold exactly the expected files, with no link that leaves it.
pub(crate) fn verify_tree_members(
    directory: &Path,
    expected: &mut HashMap<&Path, u64>,
) -> Result<(), String> {
    let metadata =
        std::fs::symlink_metadata(directory).map_err(|_| "CORE_RUNTIME_TREE_UNVERIFIED")?;
    if metadata.file_type().is_symlink() {
        return Err("CORE_RUNTIME_TREE_UNVERIFIED".into());
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return Err("CORE_RUNTIME_TREE_UNVERIFIED".into());
        }
    }
    for entry in
        std::fs::read_dir(directory).map_err(|error| format!("CORE_RUNTIME_TREE_READ: {error}"))?
    {
        let entry = entry.map_err(|error| error.to_string())?;
        let metadata =
            std::fs::symlink_metadata(entry.path()).map_err(|error| error.to_string())?;
        if metadata.file_type().is_symlink() {
            return Err("CORE_RUNTIME_TREE_UNVERIFIED".into());
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            if metadata.file_attributes() & 0x400 != 0 {
                return Err("CORE_RUNTIME_TREE_UNVERIFIED".into());
            }
        }
        if metadata.is_dir() {
            verify_tree_members(&entry.path(), expected)?;
        } else if !metadata.is_file()
            || expected.remove(entry.path().as_path()) != Some(metadata.len())
        {
            return Err("CORE_RUNTIME_TREE_UNVERIFIED".into());
        }
    }
    Ok(())
}
