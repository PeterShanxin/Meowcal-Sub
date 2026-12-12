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

pub(crate) use record::{ChoiceOrigin, RecognitionProfile, Record};
pub(crate) use store::is_record_file;
pub(crate) use tracker::ReaderObservation;

use crate::config::AppConfig;
use crate::sync_utils::lock_or_recover;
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
/// Serializes file writes so the last snapshot taken is the last one saved.
static WRITE: Mutex<()> = Mutex::new(());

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
fn log_dir() -> Option<std::path::PathBuf> {
    (!cfg!(test)).then(crate::app_logging::resolve_log_dir)
}

fn save_later() {
    if cfg!(test) {
        return;
    }
    tauri::async_runtime::spawn_blocking(|| {
        let _write = lock_or_recover(&WRITE);
        let saved = lock_or_recover(&CURRENT)
            .as_ref()
            .and_then(|tracker| Some((tracker.file.clone()?, tracker.snapshot())));
        if let Some((path, record)) = saved {
            let off = crate::logging_settings::is_off();
            if store::persist(&path, &record, off).is_err() {
                tracing::warn!("Runtime Diagnostics could not be saved");
            }
        }
    });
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
    *lock_or_recover(&CURRENT) = Some(tracker);
    save_later();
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
    let core = with_session(session_id, |tracker| !tracker.core_known())
        .unwrap_or(false)
        .then(core_facts)
        .flatten();
    let due = with_session(session_id, |tracker| {
        if let Some(core) = core {
            tracker.set_core(core);
        }
        tracker.cue(recognition_ms, translation_ms, total_ms);
        if let Some(label) = acceleration {
            tracker.backend(label);
        }
        let due = tracker.last_saved.elapsed() >= SAVE_INTERVAL;
        if due {
            tracker.last_saved = Instant::now();
        }
        due
    });
    if due == Some(true) {
        save_later();
    }
}

/// A pipeline stage failed with a support code. Counted even when logging is Off.
pub(crate) fn failure(session_id: u64, code: &str) {
    with_session(session_id, |tracker| tracker.failure(code));
}

pub(crate) fn end(session_id: u64) {
    with_session(session_id, Tracker::finish);
    save_later();
}

/// Logging was turned Off: drop this run's saved records and keep memory only.
pub(crate) fn logging_off() {
    if cfg!(test) {
        return;
    }
    tauri::async_runtime::spawn_blocking(|| {
        let _write = lock_or_recover(&WRITE);
        if let Some(dir) = log_dir() {
            store::remove_process_records(&dir);
        }
    });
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
