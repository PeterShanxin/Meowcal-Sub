//! One age limit and one shared size limit for everything the app saves under
//! its log folder: session logs, Runtime Diagnostics records and verbose
//! evidence. A background thread applies both at startup and during long runs,
//! whatever the logging level.
use crate::diagnostic_artifacts::{evidence, Removal};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant, SystemTime};

pub(crate) const RETENTION: Duration = Duration::from_secs(7 * 24 * 60 * 60);
/// About half an hour of normal playback with Verbose on.
const MAX_BYTES: u64 = 1024 * 1024 * 1024;
const INTERVAL: Duration = Duration::from_secs(10 * 60);

/// What session logs and runtime records held after the last sweep.
static SESSION_BYTES: AtomicU64 = AtomicU64::new(0);

/// The part of the shared limit that verbose evidence can fill.
pub(crate) fn evidence_limit() -> u64 {
    MAX_BYTES.saturating_sub(SESSION_BYTES.load(Ordering::Relaxed))
}

/// Start the sweeps. `active` is this process's own session log.
pub(crate) fn start(logs: PathBuf, active: Option<PathBuf>) {
    let sweeps = move || loop {
        let started = Instant::now();
        let kept = sweep(&logs, active.as_deref(), SystemTime::now(), MAX_BYTES);
        SESSION_BYTES.store(kept, Ordering::Relaxed);
        // A folder with very many records must not keep a core busy.
        std::thread::sleep(INTERVAL.max(started.elapsed() * 20));
    };
    if std::thread::Builder::new()
        .name("log-retention".into())
        .spawn(sweeps)
        .is_err()
    {
        tracing::warn!("Local log cleanup could not start");
    }
}

/// One session file or one whole evidence record.
pub(crate) struct Saved {
    pub path: PathBuf,
    pub size: u64,
    /// For an image that later records repeat, when its newest repeat was saved.
    pub used: SystemTime,
    pub repeated: bool,
}

/// Remove expired items, then the oldest remaining ones until all of them fit
/// in `limit`. Items that cannot be removed now are left for the next sweep.
/// Returns the bytes that session logs and runtime records still use.
fn sweep(logs: &Path, active: Option<&Path>, now: SystemTime, limit: u64) -> u64 {
    let verbose = logs.join("verbose");
    let mut items: Vec<(bool, Saved)> = evidence(&verbose)
        .into_iter()
        .map(|item| (true, item))
        .chain(session_files(logs).into_iter().map(|item| (false, item)))
        .collect();
    // A repeat goes before the image it names, which carries the same time.
    items.sort_by(|(_, a), (_, b)| {
        (a.used, a.repeated, &a.path).cmp(&(b.used, b.repeated, &b.path))
    });
    let mut total: u64 = items.iter().map(|(_, item)| item.size).sum();
    let mut session: u64 = items
        .iter()
        .filter(|(is_evidence, _)| !is_evidence)
        .map(|(_, item)| item.size)
        .sum();
    let mut removal = Removal::new(&verbose);
    let mut writer_busy = false;
    for (is_evidence, item) in &items {
        let expired = now
            .duration_since(item.used)
            .is_ok_and(|age| age > RETENTION);
        if !expired && total <= limit {
            break;
        }
        if active == Some(item.path.as_path()) || (*is_evidence && writer_busy) {
            continue;
        }
        let removed = if *is_evidence {
            removal.remove(&item.path)
        } else {
            std::fs::remove_file(&item.path)
        };
        match removed {
            Ok(()) => {
                total -= item.size;
                if !is_evidence {
                    session -= item.size;
                }
            }
            Err(error) => {
                writer_busy |= *is_evidence && error.kind() == io::ErrorKind::WouldBlock;
            }
        }
    }
    session
}

/// The session logs and runtime records directly inside `logs`.
fn session_files(logs: &Path) -> Vec<Saved> {
    std::fs::read_dir(logs)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| {
            let path = entry.path();
            // Entry metadata describes a link itself, so a link is not a file.
            let metadata = entry.metadata().ok()?;
            if !metadata.is_file() || !owned_file(&path) {
                return None;
            }
            Some(Saved {
                size: metadata.len(),
                used: metadata.modified().ok()?,
                repeated: false,
                path,
            })
        })
        .collect()
}

fn owned_file(path: &Path) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .is_some_and(|name| {
            name.starts_with("meowcal-sub_")
                && (name.ends_with(".log") || crate::runtime_diagnostics::is_record_file(path))
        })
}

#[cfg(test)]
#[path = "log_retention_tests.rs"]
mod tests;
