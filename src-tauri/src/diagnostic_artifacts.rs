//! Explicitly opted-in local OCR evidence, bounded independently from session logs.
use crate::logging_settings;
use std::collections::HashMap;
use std::hash::{Hash, Hasher};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use tokio::sync::Semaphore;

// About half an hour of normal playback on a laptop that saves every frame.
const MAX_BYTES: u64 = 1024 * 1024 * 1024;
const MAX_FRAME_BYTES: usize = 64 * 1024 * 1024;
/// In a record that holds an image: the name of its newest repeat.
const REPEAT_MARKER: &str = "newest-repeat";
static NEXT: AtomicU64 = AtomicU64::new(0);
tokio::task_local! { static FRAME: (u64, u64); }

type Recognition = Result<crate::ocr::OcrResult, (crate::ocr::OcrError, &'static str)>;

pub async fn capture<F: std::future::Future<Output = Recognition>>(
    session_id: u64,
    capture_id: u64,
    frame: &crate::capture::CaptureResult,
    operation: F,
) -> F::Output {
    FRAME
        .scope((session_id, capture_id), async {
            let token = crate::pipeline_session::PipelineToken {
                session_id,
                capture_id,
            };
            let started = std::time::Instant::now();
            crate::feedback::trace::observe(token, "ocr", "running", None, None);
            record("capture", || {
                (
                    serde_json::json!({}),
                    Some((frame.data.clone(), frame.width, frame.height)),
                )
            });
            let result = operation.await;
            let (status, code) = match &result {
                Ok(result) => {
                    crate::feedback::trace::ocr_text(token, &result.text);
                    (if result.is_empty() { "empty" } else { "ok" }, None)
                }
                Err(_) => ("failed", Some("OCR_FAILED")),
            };
            crate::feedback::trace::observe(
                token,
                "ocr",
                status,
                Some(started.elapsed().as_millis() as u64),
                code,
            );
            result
        })
        .await
}

type Evidence = (serde_json::Value, Option<(Vec<u8>, u32, u32)>);

pub fn record(kind: &'static str, evidence: impl FnOnce() -> Evidence) {
    if !logging_settings::verbose() {
        if REPEATS_PRIMED.swap(false, Ordering::Relaxed) {
            repeats().forget();
        }
        return;
    }
    let identity = FRAME.try_with(|identity| *identity).ok();
    let _ = try_offload(write_slots(), || {
        let (detail, frame) = evidence();
        let timestamp = chrono::Utc::now().to_rfc3339();
        move || {
            if !logging_settings::verbose() {
                return Ok(());
            }
            let record = serde_json::json!({
                "kind": kind, "profile": crate::app_logging::profile_label(),
                "timestamp": timestamp, "frame": identity, "detail": detail,
            });
            let image = save(
                repeats(),
                &crate::app_logging::resolve_log_dir().join("verbose"),
                kind,
                record,
                frame,
                MAX_BYTES,
                logging_settings::verbose,
            )?;
            if let ("capture", Some((session_id, capture_id)), Some(image)) =
                (kind, identity, image)
            {
                crate::feedback::trace::screenshot(
                    crate::pipeline_session::PipelineToken {
                        session_id,
                        capture_id,
                    },
                    image.png(),
                );
            }
            Ok(())
        }
    });
}

/// A frame's new PNG with its fingerprint, or the PNG already saved for an
/// identical previous frame, with the record directory that holds it.
enum Image {
    Fresh(u64, Arc<Vec<u8>>),
    Repeat { png: Arc<Vec<u8>>, record: String },
}

impl Image {
    fn png(&self) -> &[u8] {
        match self {
            Image::Fresh(_, png) | Image::Repeat { png, .. } => png,
        }
    }
}

static REPEATS_PRIMED: AtomicBool = AtomicBool::new(false);

/// The last saved frame of one kind.
struct Saved {
    fingerprint: u64,
    png: Arc<Vec<u8>>,
    record: String,
}

/// Remembers the last frame of each kind so a still screen saves its image once.
#[derive(Default)]
struct Repeats {
    last: Mutex<HashMap<&'static str, Saved>>,
    /// Held from the repeat decision until the record and the cache are
    /// written, so a repeat always follows the image it names.
    turn: Mutex<()>,
}

impl Repeats {
    /// A repeat only while its original is still on disk under `root`.
    fn image(
        &self,
        root: &Path,
        kind: &'static str,
        bgra: Vec<u8>,
        width: u32,
        height: u32,
    ) -> io::Result<Image> {
        let fingerprint = fingerprint(&bgra, width, height);
        if let Some(saved) = self.lock().get(kind) {
            if saved.fingerprint == fingerprint
                && root.join(&saved.record).join("input.png").is_file()
            {
                return Ok(Image::Repeat {
                    png: Arc::clone(&saved.png),
                    record: saved.record.clone(),
                });
            }
        }
        Ok(Image::Fresh(
            fingerprint,
            Arc::new(encode_frame(bgra, width, height)?),
        ))
    }

    /// Called only once the image is on disk in `record`.
    fn remember(&self, kind: &'static str, fingerprint: u64, png: &Arc<Vec<u8>>, record: &Path) {
        let Some(record) = record.file_name().and_then(|name| name.to_str()) else {
            return;
        };
        self.lock().insert(
            kind,
            Saved {
                fingerprint,
                png: Arc::clone(png),
                record: record.to_owned(),
            },
        );
        REPEATS_PRIMED.store(true, Ordering::Relaxed);
    }

    fn forget(&self) {
        self.lock().clear();
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<&'static str, Saved>> {
        self.last
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn turn(&self) -> std::sync::MutexGuard<'_, ()> {
        self.turn
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// Save one evidence record. A frame identical to the last saved one of its
/// kind keeps only the text, marked `imageUnchanged` and naming the record
/// that holds the image; that record is pruned only together with its newest
/// repeat, so no saved repeat names a missing image.
/// Returns the image when the record was written.
fn save(
    repeats: &Repeats,
    root: &Path,
    kind: &'static str,
    mut record: serde_json::Value,
    frame: Option<(Vec<u8>, u32, u32)>,
    limit: u64,
    allowed: impl Fn() -> bool,
) -> io::Result<Option<Image>> {
    let _turn = repeats.turn();
    let image = frame
        .map(|(bgra, width, height)| repeats.image(root, kind, bgra, width, height))
        .transpose()?;
    if let Some(Image::Repeat {
        record: original, ..
    }) = &image
    {
        record["imageUnchanged"] = serde_json::Value::Bool(true);
        record["imageRecord"] = serde_json::Value::String(original.clone());
    }
    let json = serde_json::to_vec_pretty(&record).map_err(io::Error::other)?;
    if !allowed() {
        return Ok(None);
    }
    let (png, keep) = match &image {
        Some(Image::Fresh(_, png)) => (Some(png.as_slice()), None),
        Some(Image::Repeat { record, .. }) => (None, Some(root.join(record))),
        None => (None, None),
    };
    let Some(written) = write_record_keeping(root, &json, png, limit, &allowed, keep.as_deref())?
    else {
        return Ok(None);
    };
    if let Some(Image::Fresh(fingerprint, png)) = &image {
        repeats.remember(kind, *fingerprint, png, &written);
    }
    Ok(image)
}

fn repeats() -> &'static Repeats {
    static REPEATS: OnceLock<Repeats> = OnceLock::new();
    REPEATS.get_or_init(Repeats::default)
}

fn fingerprint(bgra: &[u8], width: u32, height: u32) -> u64 {
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    (width, height).hash(&mut hasher);
    bgra.hash(&mut hasher);
    hasher.finish()
}

fn write_slots() -> Arc<Semaphore> {
    static SLOTS: OnceLock<Arc<Semaphore>> = OnceLock::new();
    Arc::clone(SLOTS.get_or_init(|| Arc::new(Semaphore::new(2))))
}

fn try_offload<W>(slots: Arc<Semaphore>, prepare: impl FnOnce() -> W) -> bool
where
    W: FnOnce() -> io::Result<()> + Send + 'static,
{
    let Ok(permit) = slots.try_acquire_owned() else {
        return false;
    };
    let write = prepare();
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        if write().is_err() {
            tracing::warn!("Local verbose evidence could not be saved");
        }
    });
    true
}

fn encode_frame(mut bgra: Vec<u8>, width: u32, height: u32) -> io::Result<Vec<u8>> {
    let expected = (u64::from(width) * u64::from(height)).checked_mul(4);
    if expected != Some(bgra.len() as u64)
        || bgra.len() > MAX_FRAME_BYTES
        || width == 0
        || height == 0
    {
        return Err(io::Error::other("Invalid diagnostics frame"));
    }
    for pixel in bgra.as_chunks_mut::<4>().0 {
        pixel.swap(0, 2);
        // GDI's unused alpha byte can be zero; screen evidence is opaque.
        pixel[3] = 255;
    }
    let mut bytes = Vec::new();
    image::ImageEncoder::write_image(
        image::codecs::png::PngEncoder::new(&mut bytes),
        &bgra,
        width,
        height,
        image::ExtendedColorType::Rgba8,
    )
    .map_err(io::Error::other)?;
    Ok(bytes)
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

fn owned_name(name: &str) -> bool {
    name.strip_prefix("record-").is_some_and(|suffix| {
        let parts: Vec<_> = suffix.split('-').collect();
        parts.len() == 3
            && parts
                .iter()
                .all(|part| !part.is_empty() && part.bytes().all(|c| c.is_ascii_digit()))
    })
}

fn records(root: &Path) -> io::Result<Vec<(PathBuf, u64)>> {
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
        let mut size = 0;
        for file in std::fs::read_dir(entry.path())? {
            let file = file?;
            let kind = file.metadata()?;
            if !kind.is_file()
                || is_link(&kind)
                || !matches!(
                    file.file_name().to_str(),
                    Some("record.json" | "input.png" | REPEAT_MARKER)
                )
            {
                return Err(io::Error::other(
                    "Unexpected file in diagnostics record; preserved",
                ));
            }
            size += kind.len();
        }
        records.push((entry.path(), size));
    }
    records.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(records)
}

fn lock_writer(file: &std::fs::File, wait: std::time::Duration) -> io::Result<()> {
    let start = std::time::Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(()),
            Err(std::fs::TryLockError::WouldBlock) if start.elapsed() < wait => {
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            Err(error) => return Err(io::Error::other(error)),
        }
    }
}

#[cfg(test)]
fn write_record(
    root: &Path,
    json: &[u8],
    png: Option<&[u8]>,
    limit: u64,
    allowed: impl FnOnce() -> bool,
) -> io::Result<()> {
    write_record_keeping(root, json, png, limit, allowed, None).map(|_| ())
}

/// Write one record, pruning the oldest records except `keep` to stay under
/// `limit`. Returns the new record's directory, or `None` when not allowed.
fn write_record_keeping(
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
    let lock_path = root.join(".writer.lock");
    if std::fs::symlink_metadata(&lock_path).is_ok_and(|meta| !meta.is_file() || is_link(&meta)) {
        return Err(io::Error::other("Invalid diagnostics lock"));
    }
    let lock = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(lock_path)?;
    lock_writer(&lock, std::time::Duration::from_secs(2))?;
    if !allowed() {
        return Ok(None);
    }
    let previous = records(root)?;
    let mut total: u64 = previous.iter().map(|(_, size)| size).sum();
    // Originals whose newest repeat is still on disk, with that repeat's name.
    let mut held: Vec<(PathBuf, u64, String)> = Vec::new();
    for (directory, size) in previous {
        if total.saturating_add(incoming) <= limit {
            break;
        }
        if keep == Some(directory.as_path()) {
            continue;
        }
        if let Some(repeat) = newest_repeat(root, &directory)? {
            held.push((directory, size, repeat));
            continue;
        }
        remove_record(&directory)?;
        total -= size;
        let name = directory.file_name().and_then(|name| name.to_str());
        while let Some(index) = held
            .iter()
            .position(|(_, _, repeat)| Some(repeat.as_str()) == name)
        {
            let (original, size, _) = held.swap_remove(index);
            remove_record(&original)?;
            total -= size;
        }
    }
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(io::Error::other)?
        .as_nanos();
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
        let marker = original.join(REPEAT_MARKER);
        if std::fs::symlink_metadata(&marker).is_ok_and(|meta| !meta.is_file() || is_link(&meta)) {
            return Err(io::Error::other("Invalid diagnostics repeat marker"));
        }
        std::fs::write(marker, name.as_encoded_bytes())?;
    }
    Ok(Some(directory))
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

fn remove_record(directory: &Path) -> io::Result<()> {
    plain_directory(directory)?;
    for name in ["record.json", "input.png", REPEAT_MARKER] {
        match std::fs::remove_file(directory.join(name)) {
            Ok(()) => (),
            Err(error) if error.kind() == io::ErrorKind::NotFound => (),
            Err(error) => return Err(error),
        }
    }
    std::fs::remove_dir(directory)
}

#[cfg(test)]
#[path = "diagnostic_artifacts_tests.rs"]
mod tests;
