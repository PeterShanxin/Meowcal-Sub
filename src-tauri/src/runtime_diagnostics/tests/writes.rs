use super::{facts, record, tracker, Backend, Latency, Record, Tracker};
use crate::runtime_diagnostics::{self, store};
use std::path::PathBuf;
use std::time::{Duration, SystemTime};

struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        let path =
            std::env::temp_dir().join(format!("runtime-diagnostics-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

static WRITER_TEST: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[test]
fn a_delayed_final_save_keeps_the_finished_sessions_path_and_measurements() {
    let _guard = WRITER_TEST.lock().unwrap();
    let folder = Folder::new();
    let path = store::file_in(&folder.0, "dev", 7);
    let mut first = tracker();
    first.file = Some(path.clone());
    runtime_diagnostics::save_later(&first);
    *runtime_diagnostics::CURRENT.lock().unwrap() = Some(first);
    runtime_diagnostics::failure(7, "OCR_FAILED");
    runtime_diagnostics::cue_displayed(7, 50, 300, 670, Some("gpu"));
    runtime_diagnostics::end(7);
    let mut next = Tracker::new(facts());
    let next_path = store::file_in(&folder.0, "dev", 1);
    next.file = Some(next_path.clone());
    runtime_diagnostics::save_later(&next);
    *runtime_diagnostics::CURRENT.lock().unwrap() = Some(next);
    runtime_diagnostics::flush_pending();
    *runtime_diagnostics::CURRENT.lock().unwrap() = None;
    let new_session: Record = serde_json::from_slice(&std::fs::read(next_path).unwrap()).unwrap();
    assert!(new_session.error_counts.is_empty());
    assert_eq!(new_session.latency, Latency::default());
    let saved: Record = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    assert_eq!(saved.error_counts["OCR_FAILED"], 1);
    assert_eq!(saved.latency.end_to_end_ms, Some(670));
    assert_eq!(saved.translation_backend, Backend::Gpu);
}

#[test]
fn turning_logging_off_discards_saves_waiting_for_the_writer() {
    let _guard = WRITER_TEST.lock().unwrap();
    let folder = Folder::new();
    let path = store::file_in(&folder.0, "dev", 7);
    let mut first = tracker();
    first.file = Some(path.clone());
    runtime_diagnostics::save_later(&first);
    runtime_diagnostics::logging_off();
    runtime_diagnostics::flush_pending();
    assert!(!path.exists());
}

#[test]
fn a_finished_session_waiting_for_the_writer_still_counts_after_logging_turns_off() {
    let _guard = WRITER_TEST.lock().unwrap();
    let folder = Folder::new();
    let mut finished = tracker();
    finished.file = Some(store::file_in(&folder.0, "dev", 7));
    finished.finish();
    let mut running = Tracker::new(facts());
    running.file = Some(store::file_in(&folder.0, "dev", 8));
    runtime_diagnostics::save_later(&finished);
    runtime_diagnostics::save_later(&running);
    runtime_diagnostics::logging_off();
    let waiting = runtime_diagnostics::WRITER.lock().unwrap().pending.len();
    assert_eq!(waiting, 2, "the finished session and the clean-up");
    runtime_diagnostics::flush_pending();
}

#[test]
fn logging_off_keeps_the_record_off_the_disk() {
    let folder = Folder::new();
    let path = store::file_in(&folder.0, "dev", 7);
    store::persist(&path, &record(), true).unwrap();
    assert!(std::fs::read_dir(&folder.0).unwrap().next().is_none());
    assert!(store::latest(&folder.0, SystemTime::now()).is_none());
    store::persist(&path, &record(), false).unwrap();
    assert!(store::latest(&folder.0, SystemTime::now()).is_some());
}

#[test]
fn an_invalid_record_is_never_saved() {
    let folder = Folder::new();
    let mut invalid = record();
    invalid.source_tag = "Moonrise at the observatory".into();
    let path = store::file_in(&folder.0, "dev", 7);
    assert!(store::persist(&path, &invalid, false).is_err());
    assert!(!path.exists());
}

#[test]
fn saved_records_expire_and_a_damaged_one_is_skipped() {
    let folder = Folder::new();
    let old = folder.0.join("a.runtime.json");
    let fresh = folder.0.join("b.runtime.json");
    let damaged = folder.0.join("c.runtime.json");
    store::persist(&old, &record(), false).unwrap();
    store::persist(&fresh, &record(), false).unwrap();
    std::fs::write(&damaged, b"{\"subtitle\":\"Moonrise\"}").unwrap();
    let later = SystemTime::now() + store::RETENTION + Duration::from_secs(60);
    assert!(store::latest(&folder.0, later).is_none());
    assert!(store::latest(&folder.0, SystemTime::now()).is_some());
    std::fs::remove_file(&fresh).unwrap();
    std::fs::remove_file(&old).unwrap();
    assert!(store::latest(&folder.0, SystemTime::now()).is_none());
}

#[test]
fn only_this_runs_records_are_removed_when_logging_turns_off() {
    let folder = Folder::new();
    let own = store::file_in(&folder.0, "dev", 7);
    let other = folder
        .0
        .join("meowcal-sub_dev_2026-01-01_00-00-00_1_s1.runtime.json");
    let log = folder
        .0
        .join(format!("meowcal-sub_dev_x_{}.log", std::process::id()));
    for path in [&own, &other] {
        store::persist(path, &record(), false).unwrap();
    }
    std::fs::write(&log, b"log").unwrap();
    store::remove_process_records(&folder.0);
    assert!(!own.exists());
    assert!(other.exists());
    assert!(log.exists());
}
