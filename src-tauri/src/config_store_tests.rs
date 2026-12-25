use super::*;
use crate::config_save::{save_to, write_atomic, Provenance};
use crate::engine_config::ManagedLocalRuntimeConfig;
#[cfg(target_os = "windows")]
use std::os::windows::fs::OpenOptionsExt;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("meowcal-config-store-{name}"));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn registered() -> AppConfig {
    let mut config = AppConfig::default();
    config.translation.local_engine.model = Some("HY-MT1.5-1.8B-Q4_K_M".to_string());
    config.translation.local_engine.endpoint_url = Some("http://127.0.0.1:11436".to_string());
    config.translation.local_engine.managed_runtime = Some(ManagedLocalRuntimeConfig {
        kind: "hy-mt".to_string(),
        executable_path: r"D:\engine\llama-server.exe".to_string(),
        model_path: r"D:\engine\HY-MT.gguf".to_string(),
        port: 11_436,
    });
    config
}

#[path = "config_history_tests.rs"]
mod history_tests;

// The distinction the whole module turns on.
#[test]
fn a_missing_config_is_a_first_run_not_a_failure() {
    let dir = temp_dir("missing");
    let (_, recovery) = load_durable(&dir.join("config.json"));
    assert_eq!(recovery, Recovery::FirstRun);
}

// Issue #64: this used to return defaults, indistinguishable from a first
// run, and the next save erased the engine registration for good.
#[test]
fn an_unparseable_config_is_not_treated_as_absent() {
    let dir = temp_dir("unparseable");
    let path = dir.join("config.json");
    fs::write(&path, "{ this is not json").unwrap();

    assert!(matches!(read_from(&path), LoadOutcome::Corrupt(_)));
}

// The exact shape an interrupted `fs::write` leaves behind.
#[test]
fn a_truncated_config_is_corrupt_rather_than_empty_settings() {
    let dir = temp_dir("truncated");
    let path = dir.join("config.json");
    fs::write(&path, "").unwrap();

    assert!(matches!(read_from(&path), LoadOutcome::Corrupt(_)));
}

// A key added to `AppConfig` after a config was written must cost that key, not
// the whole file - a failed parse is what #64 turns into a wipe.
#[test]
fn a_config_missing_a_field_still_loads() {
    let dir = temp_dir("missing-field");
    let path = dir.join("config.json");
    let mut partial = serde_json::to_value(registered()).unwrap();
    partial.as_object_mut().unwrap().remove("minimizeToTray");
    partial.as_object_mut().unwrap().remove("overlay");
    fs::write(&path, serde_json::to_string_pretty(&partial).unwrap()).unwrap();

    let LoadOutcome::Loaded(config) = read_from(&path) else {
        panic!("a config missing optional keys should still load");
    };
    // The engine registration is the thing that must survive.
    assert!(config.translation.local_engine.managed_runtime.is_some());
}

#[test]
fn a_good_load_refreshes_the_backup() {
    let dir = temp_dir("backup-refresh");
    let path = dir.join("config.json");
    write_atomic(&path, &registered()).unwrap();

    let (_, recovery) = load_durable(&path);

    assert_eq!(recovery, Recovery::None);
    assert!(backup_path(&path).is_file());
}

// The recovery that saves the install: a corrupt config falls back to the
// last good one rather than to factory defaults.
#[test]
fn a_corrupt_config_falls_back_to_the_backup() {
    let dir = temp_dir("restore");
    let path = dir.join("config.json");
    write_atomic(&path, &registered()).unwrap();
    load_durable(&path); // establishes the backup
    fs::write(&path, "{ truncated").unwrap();

    let (config, recovery) = load_durable(&path);

    assert!(matches!(recovery, Recovery::RestoredFromBackup { .. }));
    assert!(config.translation.local_engine.managed_runtime.is_some());
}

// A recovery held only in memory is lost the moment the process ends without
// saving - a crash, Task Manager, the update handoff. The next launch would then
// find no config, take the `Missing` path, and start from defaults: the very
// loss this module prevents, one session later.
#[test]
fn a_recovered_config_is_written_back_immediately() {
    let dir = temp_dir("write-back");
    let path = dir.join("config.json");
    write_atomic(&path, &registered()).unwrap();
    load_durable(&path); // establishes the backup
    fs::write(&path, "{ truncated").unwrap();

    load_durable(&path);

    // Read the file rather than the return value: the point is that the disk
    // now holds the recovery, with no further save required.
    let LoadOutcome::Loaded(on_disk) = read_from(&path) else {
        panic!("the recovered config should be back on disk");
    };
    assert!(on_disk.translation.local_engine.managed_runtime.is_some());
}

// A config that is merely locked may be perfectly good. Treating that as
// corruption would quarantine it and overwrite it with a stale backup, throwing
// away the real settings to work around a lock that lasts a moment.
#[test]
fn a_locked_config_is_not_corrupt() {
    let dir = temp_dir("locked");
    let path = dir.join("config.json");
    write_atomic(&path, &registered()).unwrap();

    // An exclusive handle is what a scanner or backup agent holds.
    let _lock = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&path)
        .expect("exclusive handle");

    assert!(matches!(read_from(&path), LoadOutcome::Unreadable(_)));
}

// ...and the file must survive that verdict untouched, so a later launch can
// still recover the real thing.
#[test]
fn a_locked_config_is_left_on_disk() {
    let dir = temp_dir("locked-intact");
    let path = dir.join("config.json");
    write_atomic(&path, &registered()).unwrap();
    load_durable(&path); // establishes the backup

    let recovery = {
        let _lock = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .expect("exclusive handle");
        load_durable(&path).1
    };

    assert!(matches!(recovery, Recovery::UsingBackupUntilReadable(_)));
    assert!(path.is_file(), "the locked config must not be moved");
    assert!(
        !quarantine_path(&path).exists(),
        "a locked config is not corrupt and must not be quarantined"
    );
}

// With no backup either, the file may still be good: the session runs on
// defaults and a later launch gets the real settings back.
#[test]
fn a_locked_config_without_a_backup_is_left_on_disk() {
    let dir = temp_dir("locked-no-backup");
    let path = dir.join("config.json");
    write_atomic(&path, &registered()).unwrap();

    let recovery = {
        let _lock = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(0)
            .open(&path)
            .expect("exclusive handle");
        load_durable(&path).1
    };

    assert!(matches!(recovery, Recovery::DefaultsUntilReadable(_)));
    assert!(!quarantine_path(&path).exists());
    let (config, recovery) = load_durable(&path);
    assert_eq!(recovery, Recovery::None);
    assert!(config.translation.local_engine.managed_runtime.is_some());
}

// Losing the config is bad; losing the evidence of what was lost is worse.
#[test]
fn an_unusable_config_is_quarantined_rather_than_overwritten() {
    let dir = temp_dir("quarantine");
    let path = dir.join("config.json");
    fs::write(&path, "{ truncated").unwrap();

    let (_, recovery) = load_durable(&path);

    assert!(matches!(
        recovery,
        Recovery::Defaulted {
            quarantined: true,
            ..
        }
    ));
    assert!(quarantine_path(&path).is_file());
    assert!(!path.exists());
}

// `autoStart` and `startWithWindows` are written to disk but not modelled by
// `AppConfig`, so every save dropped them. Startup now saves during recovery,
// which would have erased them on the first launch after upgrading.
#[test]
fn settings_the_struct_does_not_model_survive_a_round_trip() {
    let dir = temp_dir("unmodelled");
    let path = dir.join("config.json");
    let mut original = serde_json::to_value(AppConfig::default()).unwrap();
    original["autoStart"] = serde_json::Value::Bool(false);
    original["startWithWindows"] = serde_json::Value::Bool(true);
    fs::write(&path, serde_json::to_string_pretty(&original).unwrap()).unwrap();

    let (loaded, _) = load_durable(&path);
    write_atomic(&path, &loaded).unwrap();

    let round_tripped: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(round_tripped["autoStart"], serde_json::Value::Bool(false));
    assert_eq!(
        round_tripped["startWithWindows"],
        serde_json::Value::Bool(true)
    );
}

#[test]
fn a_written_config_reads_back_identically() {
    let dir = temp_dir("roundtrip");
    let path = dir.join("config.json");
    write_atomic(&path, &registered()).unwrap();

    let LoadOutcome::Loaded(restored) = read_from(&path) else {
        panic!("expected the config to load");
    };
    assert_eq!(
        restored
            .translation
            .local_engine
            .managed_runtime
            .unwrap()
            .port,
        11_436
    );
}

// No `config.tmp.json` should survive a successful write; a leftover would
// look like an interrupted save to anyone diagnosing the next problem.
// Issue #64's permanent-wipe step: a save whose in-memory config was
// defaulted must not clear a registration that is still on disk.
// The guard must not invent a registration where none was ever recorded.

// The aftermath of a quarantine whose write-back never landed - a crash or the
// update handoff in exactly the window the write-back exists to close. Treating
// it as a first run would discard the recovery one launch later.
#[test]
fn a_missing_config_is_restored_from_the_backup() {
    let dir = temp_dir("missing-with-backup");
    let path = dir.join("config.json");
    write_atomic(&path, &registered()).unwrap();
    load_durable(&path); // establishes the backup
    fs::remove_file(&path).unwrap();

    let (config, recovery) = load_durable(&path);

    assert!(matches!(recovery, Recovery::RestoredFromBackup { .. }));
    assert!(config.translation.local_engine.managed_runtime.is_some());
    assert!(path.is_file(), "the recovery should be back on disk");
}

// Non-UTF-8 bytes are damage, not a lock. Classified as unreadable the file
// would never be quarantined, so the app would relaunch from a stale backup
// forever instead of recovering once.
#[test]
fn a_config_of_invalid_text_is_corrupt() {
    let dir = temp_dir("invalid-utf8");
    let path = dir.join("config.json");
    fs::write(&path, [0xff, 0xfe, 0x00, 0x9c, 0x01]).unwrap();

    assert!(matches!(read_from(&path), LoadOutcome::Corrupt(_)));
}

// A backup that is only locked is not "no backup" - it is an answer we do not
// have yet. Quarantining against it discards the corrupt file's evidence while
// the backup may still hold the real settings.
#[test]
fn a_corrupt_config_is_not_quarantined_against_a_locked_backup() {
    let dir = temp_dir("undecided-backup");
    let path = dir.join("config.json");
    write_atomic(&path, &registered()).unwrap();
    load_durable(&path); // establishes the backup
    fs::write(&path, "{ truncated").unwrap();

    let recovery = with_locked(&backup_path(&path), || load_durable(&path).1);

    assert!(matches!(recovery, Recovery::DefaultsUntilReadable(_)));
    assert!(
        path.is_file(),
        "the corrupt config must be left for a later launch"
    );
}

#[cfg(windows)]
fn with_locked<T>(file: &Path, run: impl FnOnce() -> T) -> T {
    let _lock = std::fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(file)
        .expect("exclusive handle");
    run()
}

// Defaults saved over a missing or damaged config used to read as clean
// settings one start later, and that start replaced the backup with them.
#[cfg(windows)]
#[test]
fn a_locked_backup_survives_a_session_on_defaults() {
    for damaged in [false, true] {
        let dir = temp_dir(&format!("undecided-survives-{damaged}"));
        let path = dir.join("config.json");
        write_atomic(&backup_path(&path), &registered()).unwrap();
        if damaged {
            fs::write(&path, "{ truncated").unwrap();
        }

        let (config, recovery) = with_locked(&backup_path(&path), || load_durable(&path));
        assert!(matches!(recovery, Recovery::DefaultsUntilReadable(_)));
        assert!(save_to(&path, &config, Provenance::Undecided).is_err());

        let (config, _) = load_durable(&path);
        assert!(config.translation.local_engine.managed_runtime.is_some());
    }
}

#[test]
fn a_missing_config_with_a_damaged_backup_is_not_a_first_run() {
    let dir = temp_dir("missing-damaged-backup");
    let path = dir.join("config.json");
    fs::write(backup_path(&path), "{ truncated").unwrap();
    assert!(matches!(load_durable(&path).1, Recovery::Defaulted { .. }));
}
