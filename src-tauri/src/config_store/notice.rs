//! What Home says when this run did not read its settings the usual way (#70).

use super::{backup_path, quarantine_path, Recovery};
use crate::app_profile::AppProfile;
use crate::sync_utils::lock_or_recover;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum RecoveryKind {
    /// The backup is the settings file now.
    Restored,
    /// A settings file could not be opened, most likely because another program
    /// holds it. It was left alone, and this run cannot save.
    InUse,
    /// Neither the file nor the backup could be used.
    Defaults,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecoveryNotice {
    pub kind: RecoveryKind,
    /// When the backup behind these settings was written; `None` if there was none.
    pub backup_saved_at_ms: Option<u64>,
    /// The damaged settings file, if it is still there.
    pub damaged_file: Option<PathBuf>,
    /// Whether Home can offer to reopen the app, or only to quit it.
    pub can_restart: bool,
}

impl RecoveryNotice {
    fn of(recovery: &Recovery, config: &Path, backup_saved_at_ms: Option<u64>) -> Option<Self> {
        let damaged_file = |quarantined| match quarantined {
            true => Some(quarantine_path(config)),
            false => [config.to_path_buf(), backup_path(config)]
                .into_iter()
                .find(|file| file.is_file()),
        };
        let (kind, backup_saved_at_ms, damaged_file) = match recovery {
            Recovery::None | Recovery::FirstRun => return None,
            Recovery::RestoredFromBackup { quarantined, .. } => (
                RecoveryKind::Restored,
                backup_saved_at_ms,
                // Otherwise the restored settings took the place of the file.
                quarantined.then(|| quarantine_path(config)),
            ),
            Recovery::UsingBackupUntilReadable(_) => {
                (RecoveryKind::InUse, backup_saved_at_ms, None)
            }
            Recovery::DefaultsUntilReadable(_) => (RecoveryKind::InUse, None, None),
            Recovery::Defaulted { quarantined, .. } => {
                (RecoveryKind::Defaults, None, damaged_file(*quarantined))
            }
        };
        Some(Self {
            kind,
            backup_saved_at_ms,
            damaged_file,
            can_restart: AppProfile::current().can_restart(),
        })
    }
}

/// Set once per launch by `load_and_report`, like the provenance beside it.
static NOTICE: Mutex<Option<RecoveryNotice>> = Mutex::new(None);

pub(super) fn remember(recovery: &Recovery, config: &Path, backup_saved_at_ms: Option<u64>) {
    *lock_or_recover(&NOTICE) = RecoveryNotice::of(recovery, config, backup_saved_at_ms);
}

/// `None` after a normal start and on a first run.
pub fn current() -> Option<RecoveryNotice> {
    lock_or_recover(&NOTICE).clone()
}

pub(super) fn saved_at_ms(path: &Path) -> Option<u64> {
    let modified: SystemTime = path.metadata().ok()?.modified().ok()?;
    let since_epoch = modified.duration_since(UNIX_EPOCH).ok()?;
    u64::try_from(since_epoch.as_millis()).ok()
}

#[cfg(test)]
#[path = "notice_tests.rs"]
mod tests;
