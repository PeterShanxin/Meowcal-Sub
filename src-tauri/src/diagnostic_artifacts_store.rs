//! On-disk records for verbose evidence: one directory each, pruned oldest
//! first under a cross-process writer lock.
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// In a record that holds an image: the name of its newest repeat.
const REPEAT_MARKER: &str = "newest-repeat";
/// The next marker while it is written, so a failed write leaves the old one.
const PENDING_MARKER: &str = "newest-repeat.pending";
#[path = "diagnostic_artifacts_retention.rs"]
pub(super) mod retention;
use retention::remove_record;
pub(super) static NEXT: AtomicU64 = AtomicU64::new(0);

/// The record a repeat would name lost its image before the writer lock was
/// held, for example to another process pruning it.
#[derive(Debug)]
struct OriginalGone;

impl std::fmt::Display for OriginalGone {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("Diagnostics image record is gone")
    }
}

impl std::error::Error for OriginalGone {}

pub(super) fn original_gone(error: &io::Error) -> bool {
    error
        .get_ref()
        .is_some_and(|inner| inner.is::<OriginalGone>())
}

fn is_link(metadata: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

fn plain_directory(path: &Path) -> io::Result<()> {
    match std::fs::symlink_metadata(path) {
        Ok(meta) if meta.is_dir() && !is_link(&meta) => Ok(()),
        Ok(_) => Err(io::Error::other(
            "Diagnostics directory is not a plain directory",
        )),
        Err(error) if error.kind() == io::ErrorKind::NotFound => std::fs::create_dir_all(path),
        Err(error) => Err(error),
    }
}

pub(super) fn owned_name(name: &str) -> bool {
    name.strip_prefix("record-").is_some_and(|suffix| {
        let parts: Vec<_> = suffix.split('-').collect();
        parts.len() == 3
            && parts
                .iter()
                .all(|part| !part.is_empty() && part.bytes().all(|c| c.is_ascii_digit()))
    })
}

pub(super) fn records(root: &Path) -> io::Result<Vec<(PathBuf, u64)>> {
    let mut records = Vec::new();
    for entry in std::fs::read_dir(root)? {
        let entry = entry?;
        if !owned_name(&entry.file_name().to_string_lossy()) {
            continue;
        }
        let meta = entry.metadata()?;
        if !meta.is_dir() || is_link(&meta) {
            continue;
        }
        records.push((entry.path(), record_size(&entry.path())?));
    }
    records.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(records)
}

fn record_size(directory: &Path) -> io::Result<u64> {
    inspect(directory).map(|(size, _)| size)
}

/// A record's size and when its evidence was saved.
fn inspect(directory: &Path) -> io::Result<(u64, Option<std::time::SystemTime>)> {
    let mut size = 0;
    let mut saved = None;
    for file in std::fs::read_dir(directory)? {
        let file = file?;
        let kind = file.metadata()?;
        if !kind.is_file()
            || is_link(&kind)
            || !matches!(
                file.file_name().to_str(),
                Some("record.json" | "input.png" | REPEAT_MARKER | PENDING_MARKER)
            )
        {
            return Err(io::Error::other(
                "Unexpected file in diagnostics record; preserved",
            ));
        }
        size += kind.len();
        if matches!(file.file_name().to_str(), Some("record.json" | "input.png")) {
            saved = saved.max(kind.modified().ok());
        }
    }
    Ok((size, saved))
}

/// The records a directory held when this process last finished a write
/// there. Listing thousands of records for every new one costs more than the
/// subtitles themselves.
struct Listing {
    root: PathBuf,
    /// The directory's own modified time, read while the writer lock was
    /// still held. Adding or removing a record moves it on, but two changes
    /// close together can share one time; `last_writer` covers those.
    stamp: std::time::SystemTime,
    at: std::time::Instant,
    records: Vec<(PathBuf, u64)>,
}

/// A listing older than this is read from disk again whatever the directory
/// says, in case its modified time missed a change.
const LISTING_TRUSTED_FOR: std::time::Duration = std::time::Duration::from_secs(30);
/// A change this soon after the remembered write could carry the same
/// modified time, so the listing is not trusted until this has passed.
const SAME_TIME_WITHIN: std::time::Duration = std::time::Duration::from_millis(50);
static LISTING: std::sync::Mutex<Option<Listing>> = std::sync::Mutex::new(None);

/// The process that last finished a write, as it signed the lock file.
fn last_writer(mut lock: &std::fs::File) -> Option<u32> {
    let mut signed = String::new();
    lock.seek(SeekFrom::Start(0)).ok()?;
    lock.take(16).read_to_string(&mut signed).ok()?;
    signed.trim().parse().ok()
}

/// Sign the lock file as this process, so another process's next write shows
/// here even when the directory's modified time does not move.
fn sign(mut lock: &std::fs::File) -> io::Result<()> {
    lock.set_len(0)?;
    lock.seek(SeekFrom::Start(0))?;
    lock.write_all(std::process::id().to_string().as_bytes())
}

/// The records in `root`, from memory when this process wrote last and the
/// directory has not changed since. Call with the writer lock held. The
/// listing is forgotten here and kept again by `remember`, so a write that
/// fails reads the disk next time.
fn listed(root: &Path, wrote_last: bool) -> io::Result<Vec<(PathBuf, u64)>> {
    let known = crate::sync_utils::lock_or_recover(&LISTING).take();
    if let Some(listing) = known.filter(|_| wrote_last) {
        let unchanged = std::fs::metadata(root)
            .and_then(|meta| meta.modified())
            .ok();
        let settled = listing
            .stamp
            .elapsed()
            .is_ok_and(|since| since >= SAME_TIME_WITHIN);
        if listing.root == root
            && listing.at.elapsed() < LISTING_TRUSTED_FOR
            && unchanged == Some(listing.stamp)
            && settled
        {
            return Ok(listing.records);
        }
    }
    records(root)
}

fn remember(root: &Path, records: Vec<(PathBuf, u64)>) {
    if let Ok(stamp) = std::fs::metadata(root).and_then(|meta| meta.modified()) {
        *crate::sync_utils::lock_or_recover(&LISTING) = Some(Listing {
            root: root.to_path_buf(),
            stamp,
            at: std::time::Instant::now(),
            records,
        });
    }
}

pub(super) fn lock_writer(file: &std::fs::File, wait: std::time::Duration) -> io::Result<()> {
    let start = std::time::Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(()),
            Err(std::fs::TryLockError::WouldBlock) if start.elapsed() < wait => {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            Err(error) => return Err(error.into()),
        }
    }
}

/// Lock `root` against other writers, waiting up to two seconds.
fn writer_lock(root: &Path) -> io::Result<std::fs::File> {
    let path = root.join(".writer.lock");
    if std::fs::symlink_metadata(&path).is_ok_and(|meta| !meta.is_file() || is_link(&meta)) {
        return Err(io::Error::other("Invalid diagnostics lock"));
    }
    let lock = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)?;
    lock_writer(&lock, std::time::Duration::from_secs(2))?;
    Ok(lock)
}

#[cfg(test)]
pub(super) fn write_record(
    root: &Path,
    json: &[u8],
    png: Option<&[u8]>,
    limit: u64,
    allowed: impl FnOnce() -> bool,
) -> io::Result<()> {
    write_record_keeping(root, json, png, limit, allowed, None).map(|_| ())
}

/// Write one record, pruning the oldest records except `keep` to stay under
/// `limit`. A record without an image names `keep`, which must still hold its
/// image once the lock is held; otherwise this fails and `original_gone` is
/// true for the error. Returns the new record's directory, or `None` when not
/// allowed.
pub(super) fn write_record_keeping(
    root: &Path,
    json: &[u8],
    png: Option<&[u8]>,
    limit: u64,
    allowed: impl FnOnce() -> bool,
    keep: Option<&Path>,
) -> io::Result<Option<PathBuf>> {
    let incoming = json.len() as u64 + png.map_or(0, |bytes| bytes.len() as u64);
    if incoming > limit {
        return Err(io::Error::other("Diagnostics record exceeds storage limit"));
    }
    plain_directory(root)?;
    let lock = writer_lock(root)?;
    if !allowed() {
        return Ok(None);
    }
    if keep.is_some_and(|original| {
        !std::fs::symlink_metadata(original.join("input.png"))
            .is_ok_and(|meta| meta.is_file() && !is_link(&meta))
    }) {
        return Err(io::Error::other(OriginalGone));
    }
    let wrote_last = last_writer(&lock) == Some(std::process::id());
    let mut previous = listed(root, wrote_last)?;
    // Names only move forward, even if the clock goes back, so the newest
    // record always sorts last.
    let floor = previous
        .last()
        .and_then(|(directory, _)| record_time(directory))
        .map_or(0, |time| time + 1);
    let mut total: u64 = previous.iter().map(|(_, size)| size).sum();
    // Originals whose newest repeat is still on disk, with that repeat's name.
    let mut held: Vec<(PathBuf, u64, String)> = Vec::new();
    let mut removed: Vec<PathBuf> = Vec::new();
    for (directory, size) in &previous {
        if total.saturating_add(incoming) <= limit {
            break;
        }
        if keep == Some(directory.as_path()) {
            continue;
        }
        if let Some(repeat) = newest_repeat(root, directory)? {
            held.push((directory.clone(), *size, repeat));
            continue;
        }
        // A remembered record may have been given a file since: look
        // before removing, so such a record is preserved whole.
        record_size(directory)?;
        remove_record(directory)?;
        removed.push(directory.clone());
        total -= size;
        let name = directory.file_name().and_then(|name| name.to_str());
        while let Some(index) = held
            .iter()
            .position(|(_, _, repeat)| Some(repeat.as_str()) == name)
        {
            let (original, size, _) = held.swap_remove(index);
            record_size(&original)?;
            remove_record(&original)?;
            removed.push(original);
            total -= size;
        }
    }
    previous.retain(|(directory, _)| !removed.contains(directory));
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(io::Error::other)?
        .as_nanos()
        .max(floor);
    let directory = root.join(format!(
        "record-{timestamp:020}-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    std::fs::create_dir(&directory)?;
    let write = || -> io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(directory.join("record.json"))?;
        file.write_all(json)?;
        if let Some(bytes) = png {
            let mut file = std::fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(directory.join("input.png"))?;
            file.write_all(bytes)?;
        }
        Ok(())
    };
    write()?;
    if let (Some(original), Some(name)) = (keep, directory.file_name()) {
        if let Err(error) = mark_repeat(original, name) {
            // Without the marker the original could be pruned first, leaving
            // this record naming a missing image.
            let _ = remove_record(&directory);
            return Err(error);
        }
        // The marker is part of the original's size.
        let marked = record_size(original)?;
        if let Some(entry) = previous.iter_mut().find(|(path, _)| path == original) {
            entry.1 = marked;
        }
    }
    previous.push((directory.clone(), incoming));
    if wrote_last || sign(&lock).is_ok() {
        remember(root, previous);
    }
    Ok(Some(directory))
}

/// Replace the marker in one rename, so a failed write keeps the previous one.
fn mark_repeat(original: &Path, repeat: &std::ffi::OsStr) -> io::Result<()> {
    let marker = original.join(REPEAT_MARKER);
    let pending = original.join(PENDING_MARKER);
    for path in [&marker, &pending] {
        if std::fs::symlink_metadata(path).is_ok_and(|meta| !meta.is_file() || is_link(&meta)) {
            return Err(io::Error::other("Invalid diagnostics repeat marker"));
        }
    }
    let written = std::fs::write(&pending, repeat.as_encoded_bytes())
        .and_then(|()| std::fs::rename(&pending, &marker));
    if written.is_err() {
        let _ = std::fs::remove_file(&pending);
    }
    written
}

fn record_time(directory: &Path) -> Option<u128> {
    let name = directory.file_name()?.to_str()?;
    name.strip_prefix("record-")?
        .split('-')
        .next()?
        .parse()
        .ok()
}

/// The newest repeat named in `directory`'s marker, while it is still on disk.
fn newest_repeat(root: &Path, directory: &Path) -> io::Result<Option<String>> {
    let name = match std::fs::read_to_string(directory.join(REPEAT_MARKER)) {
        Ok(name) => name,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    if !owned_name(&name) {
        return Ok(None);
    }
    Ok(std::fs::symlink_metadata(root.join(&name))
        .is_ok_and(|meta| meta.is_dir() && !is_link(&meta))
        .then_some(name))
}

#[cfg(test)]
pub(super) fn scratch_directory() -> PathBuf {
    let root = std::env::temp_dir().join(format!(
        "meowcal-diagnostics-test-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    std::fs::create_dir(&root).unwrap();
    root
}

#[cfg(test)]
#[path = "diagnostic_artifacts_store_tests.rs"]
mod tests;
