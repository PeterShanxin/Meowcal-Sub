//! Puts back the app's own copy of Core when it is missing or damaged.
//!
//! Core repairs the engine and its models, but nothing works when Core itself
//! cannot start: security software removed it, or an update left the old
//! program beside the new app. The replacement is the published archive that
//! this build was compiled against, so its hash decides and any source will do.

use std::io::{self, Cursor};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, ACCEPT};
use reqwest::Url;
use serde::Deserialize;

use crate::core_client::{self, Progress};
use crate::sync_utils::lock_or_recover;
use crate::update_download::transfer::{self, DownloadEvent, Partial, TransferError};

const LOCK: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../config/meowcal-core.lock.json"
));
/// The program goes last: until it is in place, the folder still fails its check.
const FILES: [&str; 3] = ["LICENSE", "meowcal-core.json", PROGRAM];
const PROGRAM: &str = "meowcal-core.exe";
/// On the program's own volume, so that replacing a file is a rename. Windows
/// lets a running program be renamed, but not overwritten.
const STAGING: &str = ".repair";
/// More than the unpacked files of either architecture need.
const STAGING_BYTES: u64 = 256 * 1024 * 1024;

/// What a failed try leaves for the next one in this run, so that nothing is
/// downloaded twice.
#[derive(Default)]
struct Kept {
    partial: Partial,
    /// The verified archive, when only putting its files in place failed.
    archive: Option<Vec<u8>>,
}

static KEPT: Mutex<Option<Kept>> = Mutex::new(None);

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Lock {
    repository: String,
    tag: String,
    core_version: String,
    architectures: std::collections::HashMap<String, Archive>,
}

#[derive(Clone, Deserialize)]
struct Archive {
    asset: String,
    sha256: String,
}

/// The pinned archive for this build, and where it is published.
fn release() -> Result<(Archive, [Url; 2]), String> {
    let lock: Lock =
        serde_json::from_str(LOCK).map_err(|error| format!("CORE_PROGRAM_LOCK: {error}"))?;
    let architecture = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "x64"
    };
    let archive = lock
        .architectures
        .get(architecture)
        .cloned()
        .ok_or_else(|| format!("CORE_PROGRAM_LOCK: no {architecture} archive"))?;
    let url =
        |text: String| Url::parse(&text).map_err(|error| format!("CORE_PROGRAM_LOCK: {error}"));
    let github = url(format!(
        "https://github.com/{}/releases/download/{}/{}",
        lock.repository, lock.tag, archive.asset
    ))?;
    let mirror = url(format!(
        "{}/core/v{}/{}",
        crate::update_mirror::MIRROR_BASE_URL,
        lock.core_version,
        archive.asset
    ))?;
    Ok((archive, [github, mirror]))
}

/// Checks the app's own Core and replaces it when it cannot run. Returns
/// whether it had to. Nothing outside the program's folder changes.
pub async fn restore(program: PathBuf, progress: Progress) -> Result<bool, String> {
    let checked = program.clone();
    let damage = blocking(move || {
        // An old Core that outlived its app holds the engine's files.
        crate::process_lifetime::reap_orphans(&checked);
        Ok(core_client::verify_program(&checked).err())
    })
    .await?;
    let Some(reason) = damage else {
        return Ok(false);
    };
    tracing::warn!(%reason, "The app's own Core cannot run");
    if core_client::CORE_SOURCE_CANDIDATE {
        return Err(reason);
    }
    if cfg!(feature = "store") {
        return Err(format!("CORE_PROGRAM_PACKAGED: {reason}"));
    }
    let (archive, sources) = release()?;
    put_back(
        program,
        &sources,
        &archive.sha256,
        progress,
        &KEPT,
        core_client::verify_program,
    )
    .await?;
    tracing::info!("The app's own Core was replaced");
    Ok(true)
}

async fn put_back(
    program: PathBuf,
    sources: &[Url],
    sha256: &str,
    progress: Progress,
    store: &Mutex<Option<Kept>>,
    verify: impl FnOnce(&Path) -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    progress("Repair: program".into());
    let folder = program
        .parent()
        .ok_or_else(|| "CORE_PROGRAM_LOCK: the program has no folder".to_string())?
        .to_path_buf();
    let reserved = folder.clone();
    blocking(move || reserve(&reserved)).await?;
    let mut kept = lock_or_recover(store).take().unwrap_or_default();
    let bytes = match kept.archive.take() {
        Some(bytes) => bytes,
        None => download(sources, sha256, &mut kept.partial, &progress)
            .await
            .inspect_err(|_| *lock_or_recover(store) = Some(kept))?,
    };
    let (bytes, placed) = blocking(move || {
        core_client::restart_owned();
        let placed = replace(&folder, &bytes);
        discard_leftovers(&program);
        // Security software can take the new file away as it did the old one.
        let placed = placed.and_then(|()| {
            verify(&program).map_err(|reason| format!("CORE_PROGRAM_REMOVED: {reason}"))
        });
        Ok((bytes, placed))
    })
    .await?;
    placed.inspect_err(|_| {
        *lock_or_recover(store) = Some(Kept {
            archive: Some(bytes),
            ..Kept::default()
        });
    })
}

/// Removes what a replacement left beside `program`: a file that was still
/// running then, or a try that did not finish.
pub(crate) fn discard_leftovers(program: &Path) {
    if let Some(folder) = program.parent() {
        let _ = std::fs::remove_dir_all(folder.join(STAGING));
    }
}

async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(work)
        .await
        .map_err(|error| format!("CORE_TASK_FAILED: {error}"))?
}

/// Finds out before the download whether the files can be put in place.
fn reserve(folder: &Path) -> Result<(), String> {
    let staging = folder.join(STAGING);
    let room = staging.join("room");
    let made = std::fs::create_dir_all(&staging)
        .and_then(|()| std::fs::File::create(&room))
        .and_then(|file| file.set_len(STAGING_BYTES));
    let _ = std::fs::remove_file(&room);
    let _ = std::fs::remove_dir(&staging);
    made.map_err(|error| {
        if error.kind() == io::ErrorKind::PermissionDenied {
            format!("CORE_PROGRAM_READ_ONLY: {error}")
        } else {
            file_failure(&error)
        }
    })
}

async fn download(
    sources: &[Url],
    sha256: &str,
    partial: &mut Partial,
    progress: &Progress,
) -> Result<Vec<u8>, String> {
    let client = crate::update_download::client_builder()
        .build()
        .map_err(|error| format!("ENGINE_DOWNLOAD_CLIENT: {error}"))?;
    let headers =
        HeaderMap::from_iter([(ACCEPT, HeaderValue::from_static("application/octet-stream"))]);
    // The last failure comes first, as in Core's own messages.
    let mut failures: Vec<String> = Vec::new();
    for source in sources {
        let host = source.host_str().unwrap_or_default();
        let page = AtomicBool::new(false);
        let mut percent = Percent::default();
        let result = transfer::fetch_verified(
            &client,
            source,
            &headers,
            partial,
            |bytes| {
                page.store(!bytes.starts_with(b"PK"), Ordering::Relaxed);
                meowcal_core::sha256::digest_reader(&mut &bytes[..])
                    .is_ok_and(|digest| meowcal_core::sha256::encode_hex(&digest) == sha256)
            },
            |event| {
                if let Some(percent) = percent.after(&event) {
                    progress(format!("Repair: program {percent}%"));
                }
            },
        )
        .await;
        let error = match result {
            Ok(bytes) => return Ok(bytes),
            Err(error) => error,
        };
        tracing::warn!(%host, ?error, "Core could not be downloaded");
        failures.insert(
            0,
            match error {
                TransferError::Refused(status) => {
                    format!("ENGINE_DOWNLOAD_HTTP: Runtime from {host}: {status}")
                }
                TransferError::GaveUp { received, .. } => {
                    format!(
                        "ENGINE_DOWNLOAD_STREAM: Runtime from {host}: stopped at {received} bytes"
                    )
                }
                TransferError::Unverified if page.load(Ordering::Relaxed) => {
                    format!("ENGINE_DOWNLOAD_PAGE: Runtime from {host}: not an archive")
                }
                TransferError::Unverified => {
                    format!("ENGINE_DOWNLOAD_INCOMPLETE: Runtime from {host}: wrong hash")
                }
            },
        );
    }
    Err(failures.join("; "))
}

/// Turns transfer events into whole percentages, each reported once.
#[derive(Default)]
struct Percent {
    received: u64,
    total: Option<u64>,
    shown: Option<u64>,
}

impl Percent {
    fn after(&mut self, event: &DownloadEvent) -> Option<u64> {
        match event {
            DownloadEvent::Started {
                content_length,
                received,
            } => (self.total, self.received) = (*content_length, *received),
            DownloadEvent::Progress { chunk_length } => self.received += *chunk_length as u64,
            DownloadEvent::Finished => {}
        }
        let total = self.total.filter(|total| *total > 0)?;
        let percent = Some((self.received * 100 / total).min(100));
        (self.shown != percent)
            .then(|| self.shown = percent)
            .and(percent)
    }
}

/// Unpacks the verified archive and moves its files into `folder`.
fn replace(folder: &Path, archive: &[u8]) -> Result<(), String> {
    let staging = folder.join(STAGING);
    std::fs::create_dir_all(&staging).map_err(|error| file_failure(&error))?;
    let mut zip = zip::ZipArchive::new(Cursor::new(archive))
        .map_err(|error| format!("ENGINE_EXTRACT_FAILED: {error}"))?;
    for name in FILES {
        let mut entry = zip
            .by_name(name)
            .map_err(|error| format!("ENGINE_EXTRACT_FAILED: {name}: {error}"))?;
        std::fs::File::create(staging.join(name))
            .and_then(|mut file| {
                io::copy(&mut entry, &mut file)?;
                file.sync_all()
            })
            .map_err(|error| file_failure(&error))?;
    }
    for name in FILES {
        swap(&staging, folder, name).map_err(|error| file_failure(&error))?;
    }
    Ok(())
}

/// Moves the old file aside first, because it may still be running, and moves
/// it back if the new one cannot take its place.
fn swap(staging: &Path, folder: &Path, name: &str) -> io::Result<()> {
    let current = folder.join(name);
    let retired = staging.join(format!("{name}.{}", uuid::Uuid::new_v4()));
    let held = match patiently(|| std::fs::rename(&current, &retired)) {
        Ok(()) => true,
        Err(error) if error.kind() == io::ErrorKind::NotFound => false,
        Err(error) => return Err(error),
    };
    patiently(|| std::fs::rename(staging.join(name), &current)).inspect_err(|_| {
        if held {
            let _ = std::fs::rename(&retired, &current);
        }
    })
}

const ACCESS_DENIED: i32 = 5;
const SHARING_VIOLATION: i32 = 32;
const LOCK_VIOLATION: i32 = 33;
const VIRUS_INFECTED: i32 = 225;
const VIRUS_DELETED: i32 = 226;

/// Security software opens a new file to scan it, which blocks a move for a moment.
fn patiently(operation: impl Fn() -> io::Result<()>) -> io::Result<()> {
    let mut tries = 0;
    loop {
        match operation() {
            Err(error)
                if tries < 20
                    && matches!(
                        error.raw_os_error(),
                        Some(ACCESS_DENIED | SHARING_VIOLATION | LOCK_VIOLATION)
                    ) =>
            {
                tries += 1;
                std::thread::sleep(Duration::from_millis(250));
            }
            result => return result,
        }
    }
}

fn file_failure(error: &io::Error) -> String {
    let code = match error.raw_os_error() {
        Some(SHARING_VIOLATION | LOCK_VIOLATION) => "ENGINE_FILE_IN_USE",
        Some(VIRUS_INFECTED | VIRUS_DELETED) => "CORE_PROGRAM_REMOVED",
        _ => "ENGINE_REPLACE_TARGET",
    };
    format!("{code}: {error}")
}

#[cfg(test)]
#[path = "core_program_tests.rs"]
mod tests;
