//! Session records kept beside the session logs.
use super::record::Record;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

const SUFFIX: &str = ".runtime.json";

/// Records expire with the session logs. See `app_logging::cleanup_old_logs`.
pub(crate) const RETENTION: Duration = Duration::from_secs(7 * 24 * 60 * 60);

pub(crate) fn is_record_file(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| name.ends_with(SUFFIX))
}

pub(super) fn file_in(dir: &Path, build: &str, session_id: u64) -> PathBuf {
    let now = chrono::Local::now();
    dir.join(format!(
        "meowcal-sub_{build}_{}_{}_s{session_id}{SUFFIX}",
        now.format("%Y-%m-%d_%H-%M-%S"),
        std::process::id()
    ))
}

/// Write the record unless logging is Off, when it stays in memory only.
pub(super) fn persist(path: &Path, record: &Record, logging_off: bool) -> std::io::Result<()> {
    if logging_off {
        return Ok(());
    }
    record
        .validate()
        .map_err(|code| std::io::Error::new(std::io::ErrorKind::InvalidData, code))?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, serde_json::to_vec_pretty(record)?)
}

/// Delete every record this process wrote, for example when logging is turned Off.
pub(super) fn remove_process_records(dir: &Path) {
    let marker = format!("_{}_s", std::process::id());
    for path in std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
    {
        let own = path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.contains(&marker));
        if own && is_record_file(&path) {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// The newest unexpired record that still parses and validates.
pub(super) fn latest(dir: &Path, now: SystemTime) -> Option<Record> {
    let mut files: Vec<(SystemTime, PathBuf)> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| is_record_file(path))
        .filter_map(|path| {
            let modified = std::fs::metadata(&path).ok()?.modified().ok()?;
            let age = now.duration_since(modified).unwrap_or_default();
            (age <= RETENTION).then_some((modified, path))
        })
        .collect();
    files.sort_by_key(|entry| std::cmp::Reverse(entry.0));
    files.into_iter().find_map(|(_, path)| {
        let record: Record = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
        record.validate().ok()?;
        Some(record)
    })
}
