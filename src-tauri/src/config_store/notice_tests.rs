use super::*;
use crate::config::AppConfig;
use crate::config_save::write_atomic;
use crate::config_store::{backup_path, load_durable};
use std::fs;

const BACKUP_AT: u64 = 1_790_000_000_000;

fn temp_config(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("meowcal-recovery-notice-{name}"));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir.join("config.json")
}

fn notice_after_loading(path: &Path) -> Option<RecoveryNotice> {
    let (_, recovery) = load_durable(path);
    RecoveryNotice::of(&recovery, path, Some(BACKUP_AT))
}

#[test]
fn a_first_run_and_a_normal_start_say_nothing() {
    let path = temp_config("normal");
    assert_eq!(notice_after_loading(&path), None);
    write_atomic(&path, &AppConfig::default()).unwrap();
    assert_eq!(notice_after_loading(&path), None);
}

#[test]
fn a_restore_names_the_backup_and_the_damaged_file_once() {
    let path = temp_config("restored");
    write_atomic(&path, &AppConfig::default()).unwrap();
    load_durable(&path);
    fs::write(&path, "{ truncated").unwrap();

    let notice = notice_after_loading(&path).unwrap();
    assert_eq!(notice.kind, RecoveryKind::Restored);
    assert_eq!(notice.backup_saved_at_ms, Some(BACKUP_AT));
    assert_eq!(notice.damaged_file, Some(quarantine_path(&path)));
    assert!(quarantine_path(&path).is_file());

    assert_eq!(notice_after_loading(&path), None, "the next start is clean");
}

#[test]
fn a_missing_file_leaves_no_damaged_file_to_show() {
    let path = temp_config("missing");
    write_atomic(&backup_path(&path), &AppConfig::default()).unwrap();

    let notice = notice_after_loading(&path).unwrap();
    assert_eq!(notice.kind, RecoveryKind::Restored);
    assert_eq!(notice.damaged_file, None);
}

#[test]
fn defaults_say_so_and_never_date_a_backup() {
    let path = temp_config("defaults");
    fs::write(&path, "").unwrap();

    let notice = notice_after_loading(&path).unwrap();
    assert_eq!(notice.kind, RecoveryKind::Defaults);
    assert_eq!(notice.backup_saved_at_ms, None);
    assert_eq!(notice.damaged_file, Some(quarantine_path(&path)));
}

#[test]
fn a_damaged_backup_is_shown_when_it_is_all_that_is_left() {
    let path = temp_config("damaged-backup");
    fs::write(backup_path(&path), "{ truncated").unwrap();

    let notice = notice_after_loading(&path).unwrap();
    assert_eq!(notice.kind, RecoveryKind::Defaults);
    assert_eq!(notice.damaged_file, Some(backup_path(&path)));
}

#[test]
fn a_file_in_use_is_not_called_damaged() {
    let path = temp_config("in-use");
    write_atomic(&path, &AppConfig::default()).unwrap();
    let with_backup = Recovery::UsingBackupUntilReadable("could not be read".into());
    let without = Recovery::DefaultsUntilReadable("could not be read".into());
    for (recovery, saved_at) in [(with_backup, Some(BACKUP_AT)), (without, None)] {
        let notice = RecoveryNotice::of(&recovery, &path, Some(BACKUP_AT)).unwrap();
        assert_eq!(notice.kind, RecoveryKind::InUse);
        assert_eq!(notice.backup_saved_at_ms, saved_at);
        assert_eq!(notice.damaged_file, None);
    }
}

#[test]
fn home_reads_the_notice_in_its_own_spelling() {
    let notice = RecoveryNotice {
        kind: RecoveryKind::InUse,
        backup_saved_at_ms: Some(BACKUP_AT),
        damaged_file: None,
        can_restart: false,
    };
    assert_eq!(
        serde_json::to_value(notice).unwrap(),
        serde_json::json!({
            "kind": "inUse", "backupSavedAtMs": BACKUP_AT, "damagedFile": null,
            "canRestart": false
        })
    );
}
