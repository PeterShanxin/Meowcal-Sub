//! The unposted drafts of the feedback form, kept on this computer.
//!
//! The form owns the draft's content. This store keeps it as one JSON document
//! beside the files that it names by SHA-256, all protected for the current
//! Windows account. A draft expires with the logs, seven days after its last change.
use super::{protect, require_main};
use crate::log_retention::RETENTION;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager, WebviewWindow};
use uuid::Uuid;

const DIRECTORY: &str = "feedback-drafts";
const DOCUMENT: &str = "draft";
const SWEEP_INTERVAL: Duration = Duration::from_secs(60 * 60);
const MAX_DOCUMENT: usize = 512 * 1024;
const MAX_FILE: usize = 16 << 20;
const MAX_FILES: usize = 128;
const MAX_REQUEST: usize = 4 + MAX_DOCUMENT + (160 << 20);

/// General feedback and an error report are written separately.
#[derive(Clone, Copy, Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Slot {
    General,
    Error,
}

impl Slot {
    fn directory(self, root: &Path) -> PathBuf {
        root.join(match self {
            Self::General => "general",
            Self::Error => "error",
        })
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct StoredFile {
    digest: String,
    /// `None` when the file was damaged or removed.
    size: Option<usize>,
}

/// The header of a save. The new files' bytes follow it.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Save {
    slot: Slot,
    draft: Value,
    /// Every file that the draft names.
    files: Vec<String>,
    added: Vec<StoredFile>,
}

#[derive(Deserialize, Serialize)]
struct Document {
    draft: Value,
    files: Vec<String>,
}

#[derive(Serialize)]
struct Loaded {
    draft: Value,
    files: Vec<StoredFile>,
}

#[derive(Debug, thiserror::Error)]
enum DraftError {
    #[error("{0}")]
    Io(#[from] io::Error),
    #[error("a named file is not in the store")]
    MissingFile,
    #[error("the saved draft is damaged")]
    Damaged,
    #[error("invalid draft")]
    Invalid,
}

impl DraftError {
    fn code(&self) -> &'static str {
        match self {
            Self::MissingFile => "FEEDBACK_DRAFT_FILE_MISSING",
            Self::Damaged => "FEEDBACK_DRAFT_DAMAGED",
            Self::Io(_) | Self::Invalid => "FEEDBACK_DRAFT_UNAVAILABLE",
        }
    }
}

type Result<T> = std::result::Result<T, DraftError>;

fn valid_digest(digest: &str) -> bool {
    digest.len() == 64
        && digest
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// Split a length-prefixed JSON header from the bytes behind it.
fn split(bytes: &[u8]) -> Result<(&[u8], &[u8])> {
    let (length, rest) = bytes.split_at_checked(4).ok_or(DraftError::Invalid)?;
    let length = u32::from_be_bytes(length.try_into().map_err(|_| DraftError::Invalid)?) as usize;
    if length > MAX_DOCUMENT {
        return Err(DraftError::Invalid);
    }
    rest.split_at_checked(length).ok_or(DraftError::Invalid)
}

fn write_protected(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let bytes = protect::protect(bytes)?;
    let stage = path.with_file_name(format!("{}.tmp", Uuid::new_v4()));
    let mut file = File::create_new(&stage)?;
    let result = file.write_all(&bytes).and_then(|()| file.sync_all());
    drop(file);
    let result = result.and_then(|()| patiently(|| fs::rename(&stage, path)));
    if result.is_err() {
        let _ = fs::remove_file(stage);
    }
    result
}

/// Another program, such as a virus scanner, may hold a file for a moment.
fn patiently<T>(action: impl Fn() -> io::Result<T>) -> io::Result<T> {
    let mut tries = 5;
    loop {
        match action() {
            Err(error) if error.kind() != io::ErrorKind::NotFound && tries > 1 => tries -= 1,
            result => return result,
        }
        std::thread::sleep(Duration::from_millis(200));
    }
}

/// `None` when the file is gone or damaged. An error means that it may still be whole.
fn read_file(dir: &Path, digest: &str) -> io::Result<Option<Vec<u8>>> {
    if !valid_digest(digest) {
        return Ok(None);
    }
    match patiently(|| fs::read(dir.join(digest))) {
        Ok(bytes) => Ok(protect::unprotect(&bytes)
            .ok()
            .filter(|bytes| hash(bytes) == digest)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn locked<T>(root: &Path, action: impl FnOnce() -> Result<T>) -> Result<T> {
    fs::create_dir_all(root)?;
    let lock = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join("lock"))?;
    lock.lock()?;
    action()
}

fn save(root: &Path, request: &[u8]) -> Result<()> {
    let (header, mut data) = split(request)?;
    let request: Save = serde_json::from_slice(header).map_err(|_| DraftError::Invalid)?;
    if request.files.len() > MAX_FILES || !request.files.iter().all(|name| valid_digest(name)) {
        return Err(DraftError::Invalid);
    }
    let mut added = Vec::with_capacity(request.added.len());
    for file in &request.added {
        let size = file.size.ok_or(DraftError::Invalid)?;
        let (bytes, rest) = data.split_at_checked(size).ok_or(DraftError::Invalid)?;
        if size > MAX_FILE || !request.files.contains(&file.digest) || hash(bytes) != file.digest {
            return Err(DraftError::Invalid);
        }
        added.push((&file.digest, bytes));
        data = rest;
    }
    if !data.is_empty() {
        return Err(DraftError::Invalid);
    }
    let document = serde_json::to_vec(&Document {
        draft: request.draft,
        files: request.files.clone(),
    })
    .map_err(|_| DraftError::Invalid)?;
    locked(root, || {
        let dir = request.slot.directory(root);
        fs::create_dir_all(&dir)?;
        for (digest, bytes) in added {
            write_protected(&dir.join(digest), bytes)?;
        }
        if !request.files.iter().all(|name| dir.join(name).is_file()) {
            return Err(DraftError::MissingFile);
        }
        write_protected(&dir.join(DOCUMENT), &document)?;
        for entry in fs::read_dir(&dir)?.flatten() {
            let name = entry.file_name();
            if name != DOCUMENT && !request.files.iter().any(|file| name == file.as_str()) {
                let _ = fs::remove_file(entry.path());
            }
        }
        Ok(())
    })
}

fn expired(dir: &Path, now: SystemTime) -> bool {
    let changed = |path: &Path| fs::metadata(path).and_then(|data| data.modified());
    // Without a document, only an interrupted save is left.
    changed(&dir.join(DOCUMENT))
        .or_else(|_| changed(dir))
        .is_ok_and(|changed| now.duration_since(changed).is_ok_and(|age| age > RETENTION))
}

fn remove(dir: &Path) -> io::Result<()> {
    // Without its document, a draft is gone even if a file stays behind.
    for result in [fs::remove_file(dir.join(DOCUMENT)), fs::remove_dir_all(dir)] {
        match result {
            Err(error) if error.kind() != io::ErrorKind::NotFound => return Err(error),
            _ => {}
        }
    }
    Ok(())
}

/// The saved draft in the form's own framing. Empty when there is none.
fn load(root: &Path, slot: Slot, now: SystemTime) -> Result<Vec<u8>> {
    let dir = slot.directory(root);
    if !dir.exists() {
        return Ok(Vec::new());
    }
    locked(root, || {
        if expired(&dir, now) {
            remove(&dir)?;
        }
        let document = match patiently(|| fs::read(dir.join(DOCUMENT))) {
            Ok(bytes) => protect::unprotect(&bytes).map_err(|_| DraftError::Damaged)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.into()),
        };
        let document: Document =
            serde_json::from_slice(&document).map_err(|_| DraftError::Damaged)?;
        let mut files = Vec::with_capacity(document.files.len());
        let mut data = Vec::new();
        for digest in document.files {
            let bytes = read_file(&dir, &digest)?;
            files.push(StoredFile {
                digest,
                size: bytes.as_ref().map(Vec::len),
            });
            data.extend(bytes.unwrap_or_default());
        }
        let header = serde_json::to_vec(&Loaded {
            draft: document.draft,
            files,
        })
        .map_err(|_| DraftError::Invalid)?;
        let mut response = Vec::with_capacity(4 + header.len() + data.len());
        response.extend((header.len() as u32).to_be_bytes());
        response.extend(header);
        response.extend(data);
        Ok(response)
    })
}

fn discard(root: &Path, slot: Slot) -> Result<()> {
    let dir = slot.directory(root);
    if !dir.exists() {
        return Ok(());
    }
    locked(root, || Ok(remove(&dir)?))
}

fn sweep(root: &Path, now: SystemTime) -> Result<()> {
    let sweep_slot = |slot: Slot| {
        let dir = slot.directory(root);
        if !expired(&dir, now) {
            return Ok(());
        }
        // A save can finish while this waits for the lock.
        locked(root, || match expired(&dir, now) {
            true => Ok(remove(&dir)?),
            false => Ok(()),
        })
    };
    // One slot that cannot be removed does not keep the other.
    [Slot::General, Slot::Error]
        .map(sweep_slot)
        .into_iter()
        .collect()
}

/// Remove expired drafts at startup and during long runs.
pub fn start(app: &AppHandle) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let root = dir.join(DIRECTORY);
    let sweeps = move || loop {
        if let Err(error) = sweep(&root, SystemTime::now()) {
            tracing::warn!(%error, "Expired feedback drafts could not be removed");
        }
        std::thread::sleep(SWEEP_INTERVAL);
    };
    if std::thread::Builder::new()
        .name("draft-retention".into())
        .spawn(sweeps)
        .is_err()
    {
        tracing::warn!("Feedback draft cleanup could not start");
    }
}

async fn run<T: Send + 'static>(
    window: &WebviewWindow,
    operation: &'static str,
    action: impl FnOnce(&Path) -> Result<T> + Send + 'static,
) -> std::result::Result<T, String> {
    require_main(window)?;
    let error = |error: DraftError| {
        tracing::error!(operation, %error, "Feedback draft unavailable");
        error.code().to_owned()
    };
    let dir = window
        .path()
        .app_data_dir()
        .map_err(|err| error(io::Error::other(err).into()))?;
    tokio::task::spawn_blocking(move || action(&dir.join(DIRECTORY)))
        .await
        .map_err(|err| error(io::Error::other(err).into()))?
        .map_err(error)
}

#[tauri::command]
pub async fn feedback_draft_load(
    window: WebviewWindow,
    slot: Slot,
) -> std::result::Result<Response, String> {
    run(&window, "load", move |root| {
        load(root, slot, SystemTime::now())
    })
    .await
    .map(Response::new)
}

#[tauri::command]
pub async fn feedback_draft_save(
    window: WebviewWindow,
    request: Request<'_>,
) -> std::result::Result<(), String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err(DraftError::Invalid.code().into());
    };
    if bytes.len() > MAX_REQUEST {
        return Err(DraftError::Invalid.code().into());
    }
    let bytes = bytes.clone();
    run(&window, "save", move |root| save(root, &bytes)).await
}

#[tauri::command]
pub async fn feedback_draft_discard(
    window: WebviewWindow,
    slot: Slot,
) -> std::result::Result<(), String> {
    run(&window, "discard", move |root| discard(root, slot)).await
}

#[cfg(test)]
#[path = "draft_tests.rs"]
mod tests;
