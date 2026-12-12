//! Runtime Diagnostics (ADR-0013): one record per translation session.
//!
//! The pipeline reports events here; `Tracker` folds them into a record made of
//! codes and numbers. The latest session's record lives in memory. Unless
//! logging is Off, it is also saved beside the session logs and expires with
//! them. Feedback reads it through `latest` and the reporter decides whether to
//! send it.
mod record;
mod store;
#[cfg(test)]
mod tests;
mod tracker;
pub mod usage;

pub(crate) use record::{ChoiceOrigin, RecognitionProfile, Record};
pub(crate) use store::is_record_file;
pub(crate) use tracker::ReaderObservation;

use crate::config::AppConfig;
use crate::sync_utils::lock_or_recover;
use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime};
use tracker::{CoreFacts, SessionFacts, Tracker};

/// A valid record for tests in other modules.
#[cfg(test)]
pub(crate) fn fixture() -> Record {
    tests::record()
}

/// How often a long session refreshes its saved record.
const SAVE_INTERVAL: Duration = Duration::from_secs(30);

static CURRENT: Mutex<Option<Tracker>> = Mutex::new(None);

enum Write {
    Save(PathBuf, Box<Record>),
    Clear,
}

// One worker drains changes in session order. The capture loop never waits
// for filesystem access, even if the previous session is still being saved.
struct Writer {
    pending: VecDeque<Write>,
    active: bool,
}

static WRITER: Mutex<Writer> = Mutex::new(Writer {
    pending: VecDeque::new(),
    active: false,
});

// A periodically saved snapshot can still change. Wait for the final
// snapshot to reach disk before including this session in usage counts.
fn active_file() -> Option<PathBuf> {
    let current = lock_or_recover(&CURRENT);
    let tracker = current.as_ref()?;
    if tracker.ended.is_none() || lock_or_recover(&WRITER).active {
        tracker.file.clone()
    } else {
        None
    }
}

fn with_session<R>(session_id: u64, update: impl FnOnce(&mut Tracker) -> R) -> Option<R> {
    let mut current = lock_or_recover(&CURRENT);
    current
        .as_mut()
        .filter(|tracker| tracker.session_id == session_id)
        .map(update)
}

fn core_facts() -> Option<CoreFacts> {
    crate::core_client::cached_status().map(|status| CoreFacts {
        version: status.version,
        model: status.model,
        cpu_locked: status.cpu_locked,
    })
}

/// Unit tests never touch the real log folder.
fn log_dir() -> Option<PathBuf> {
    (!cfg!(test)).then(crate::app_logging::resolve_log_dir)
}

fn save_later(tracker: &Tracker) {
    if let Some(path) = &tracker.file {
        queue(Write::Save(path.clone(), Box::new(tracker.snapshot())));
    }
}

fn queue(change: Write) {
    let mut writer = lock_or_recover(&WRITER);
    match &change {
        Write::Clear => writer.pending.clear(),
        Write::Save(..) if crate::logging_settings::is_off() => return,
        Write::Save(path, _) => {
            // A slow disk needs only the newest pending snapshot per session.
            if matches!(writer.pending.back(), Some(Write::Save(last, _)) if last == path) {
                writer.pending.pop_back();
            }
        }
    }
    writer.pending.push_back(change);
    if !writer.active {
        writer.active = true;
        drop(writer);
        if !cfg!(test) {
            tauri::async_runtime::spawn_blocking(flush_pending);
        }
    }
}

fn flush_pending() {
    loop {
        let mut writer = lock_or_recover(&WRITER);
        let Some(change) = writer.pending.pop_front() else {
            writer.active = false;
            return;
        };
        drop(writer);
        match change {
            Write::Save(path, record) => {
                if store::persist(&path, &record, crate::logging_settings::is_off()).is_err() {
                    tracing::warn!("Runtime Diagnostics could not be saved");
                }
            }
            Write::Clear => {
                if let Some(dir) = log_dir() {
                    store::remove_process_records(&dir);
                }
            }
        }
    }
}

pub(crate) fn begin(session_id: u64, config: &AppConfig, reader: ReaderObservation) {
    let mut tracker = Tracker::new(SessionFacts {
        session_id,
        source_tag: crate::language_catalog::canonical_tag(&config.source_language),
        target_tag: crate::language_catalog::canonical_tag(&config.target_language),
        cpu_only: config.translation.local_engine.cpu_only,
        registry_version: crate::language_catalog::registry_version(),
        reader,
        core: core_facts(),
    });
    tracker.file =
        log_dir().map(|dir| store::file_in(&dir, crate::app_logging::profile_label(), session_id));
    let mut current = lock_or_recover(&CURRENT);
    save_later(&tracker);
    *current = Some(tracker);
}

pub(crate) fn reader_changed(session_id: u64, reader: &ReaderObservation) {
    with_session(session_id, |tracker| tracker.reader_changed(reader));
}

/// A translated cue reached the overlay. The times are the island's inputs.
pub(crate) fn cue_displayed(
    session_id: u64,
    recognition_ms: u64,
    translation_ms: u64,
    total_ms: u64,
    acceleration: Option<&str>,
) {
    let core = core_facts();
    with_session(session_id, |tracker| {
        tracker.cue(recognition_ms, translation_ms, total_ms, core);
        if let Some(label) = acceleration {
            tracker.backend(label);
        }
        if tracker.last_saved.elapsed() >= SAVE_INTERVAL {
            tracker.last_saved = Instant::now();
            save_later(tracker);
        }
    });
}

/// A pipeline stage failed with a support code. Counted even when logging is Off.
pub(crate) fn failure(session_id: u64, code: &str) {
    with_session(session_id, |tracker| tracker.failure(code));
}

pub(crate) fn end(session_id: u64) {
    with_session(session_id, |tracker| {
        tracker.finish();
        save_later(tracker);
    });
}

/// Logging was turned Off: drop this run's saved records and keep memory only.
pub(crate) fn logging_off() {
    queue(Write::Clear);
}

/// The latest session's record: this run's, else the newest unexpired file.
/// Reads the disk, so call it from a blocking context.
pub(crate) fn latest() -> Option<Record> {
    let live = lock_or_recover(&CURRENT).as_ref().map(Tracker::snapshot);
    live.or_else(|| {
        if crate::logging_settings::is_off() {
            return None;
        }
        store::latest(&log_dir()?, SystemTime::now())
    })
    .filter(|record| record.validate().is_ok())
}
