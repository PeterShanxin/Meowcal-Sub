//! The base translation runtime that a Microsoft Store package carries.
//!
//! Smart App Control blocks an unsigned program in Core's writable storage. It
//! accepts the same file inside a Store package, whose catalog Microsoft signs.
//! When the package holds `runtime/<runtime id>` beside Core, Core starts the
//! engine there and never unpacks its embedded archive. Storage keeps the model.
use crate::config::ManagedLocalRuntimeConfig;
use crate::engine_artifact_io::file_matches_blocking;
use crate::engine_manifest::EngineManifest;
use crate::storage::verify_tree_members;
use serde::Deserialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const PINS: &str = include_str!("../config/packaged-runtimes.v1.json");

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PinnedFile {
    name: String,
    size_bytes: u64,
    sha256: String,
}

type Pins = HashMap<String, Vec<PinnedFile>>;

pub struct PackagedRuntime {
    id: String,
    directory: PathBuf,
    executable: PathBuf,
    files: Vec<PinnedFile>,
}

/// The runtime in this installation's package, or `None` for every other
/// channel. The app shares this library and finds the folder beside its Core.
pub fn current() -> Option<&'static PackagedRuntime> {
    static CURRENT: OnceLock<Option<PackagedRuntime>> = OnceLock::new();
    CURRENT
        .get_or_init(|| {
            let program = std::env::current_exe().ok()?;
            let folder = program.parent()?;
            let manifest = EngineManifest::shipped().ok()?;
            let mut pins = pins().ok()?;
            [folder.to_owned(), folder.join("resources").join("core")]
                .iter()
                .find_map(|folder| locate(folder, &manifest, &mut pins))
        })
        .as_ref()
}

/// The engine program for `runtime`. Its configured path stays in Core's
/// storage, because a package path changes with every Store update.
pub(crate) fn executable_for(runtime: &ManagedLocalRuntimeConfig) -> PathBuf {
    current().map_or_else(
        || PathBuf::from(&runtime.executable_path),
        |packaged| packaged.executable.clone(),
    )
}

fn pins() -> Result<Pins, serde_json::Error> {
    #[cfg(feature = "setup-drill")]
    if let Some(pins) = crate::setup_drill::packaged_runtimes() {
        return serde_json::from_str(&pins);
    }
    serde_json::from_str(PINS)
}

fn locate(folder: &Path, manifest: &EngineManifest, pins: &mut Pins) -> Option<PackagedRuntime> {
    let runtime = manifest.runtime_for_current_arch().ok()?;
    let directory = folder.join("runtime").join(&runtime.id);
    if !directory.is_dir() {
        return None;
    }
    Some(PackagedRuntime {
        id: runtime.id.clone(),
        executable: directory.join(&runtime.executable.relative_path),
        directory,
        files: pins.remove(&runtime.id)?,
    })
}

impl PackagedRuntime {
    pub fn id(&self) -> &str {
        &self.id
    }

    /// Names and sizes only, so a damaged package is found before a long read.
    pub(crate) fn check_members(&self) -> Result<(), String> {
        let files: Vec<_> = self
            .files
            .iter()
            .map(|file| (self.directory.join(&file.name), file.size_bytes))
            .collect();
        let mut expected = files
            .iter()
            .map(|(path, size)| (path.as_path(), *size))
            .collect();
        verify_tree_members(&self.directory, &mut expected).map_err(|_| damaged())?;
        if expected.is_empty() {
            Ok(())
        } else {
            Err(damaged())
        }
    }

    /// Reads every file. Call it on a thread that may block.
    pub fn verify(&self) -> Result<(), String> {
        self.check_members()?;
        let intact = self.files.iter().all(|file| {
            file_matches_blocking(
                &self.directory.join(&file.name),
                file.size_bytes,
                &file.sha256,
            )
        });
        if intact {
            Ok(())
        } else {
            Err(damaged())
        }
    }
}

/// Only Windows can replace a file in its package folder.
fn damaged() -> String {
    "CORE_PROGRAM_PACKAGED: the translation engine in the app package is damaged".into()
}

#[cfg(test)]
#[path = "packaged_runtime_tests.rs"]
mod tests;
