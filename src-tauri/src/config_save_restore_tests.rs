use super::{registered, temp_dir};
use crate::config_save::*;
use crate::config_store::{backup_path, load_durable, read_from, LoadOutcome};
use std::fs;

// The startup write-back of a recovered config is this session's own file.
// Refusing it made every settings change after a restore fail until restart.
#[test]
fn a_restored_session_keeps_saving_over_its_own_write_back() {
    let dir = temp_dir("restored-keeps-saving");
    let path = dir.join("config.json");
    let mut known_good = registered();
    known_good.target_language = "ja-JP".to_string();
    write_atomic(&path, &known_good).unwrap();
    refresh_backup(&path);
    fs::write(&path, b"{ not json").unwrap();

    let (mut session, _) = load_durable(&path);
    assert_eq!(session.target_language, "ja-JP");
    for language in ["ko-KR", "fr-FR"] {
        session.target_language = language.to_string();
        save_to(&path, &session, Provenance::Fallback).expect("the session's own file");
        let LoadOutcome::Loaded(on_disk) = read_from(&path) else {
            panic!("the saved config should load");
        };
        assert_eq!(on_disk.target_language, language);
    }

    let LoadOutcome::Loaded(backup) = read_from(&backup_path(&path)) else {
        panic!("the backup should still load");
    };
    assert_eq!(
        backup.target_language, "ja-JP",
        "a fallback session still never refreshes the backup"
    );
}

// With nothing to restore, the first save creates config.json. The second
// save must not mistake that file for one that came back on its own.
#[test]
fn a_defaulted_session_keeps_saving_after_its_first_save() {
    let dir = temp_dir("defaulted-keeps-saving");
    let path = dir.join("config.json");
    fs::write(&path, b"{ not json").unwrap();

    let (mut session, _) = load_durable(&path);
    session.target_language = "ko-KR".to_string();
    save_to(&path, &session, Provenance::Fallback).unwrap();
    session.target_language = "fr-FR".to_string();
    save_to(&path, &session, Provenance::Fallback).expect("the session's own file");

    let LoadOutcome::Loaded(on_disk) = read_from(&path) else {
        panic!("the saved config should load");
    };
    assert_eq!(on_disk.target_language, "fr-FR");
}

// Ownership lasts only while the file is what this session wrote. Anything
// else that lands there afterwards is guarded as before.
#[test]
fn a_fallback_session_still_refuses_a_file_changed_after_its_write() {
    let dir = temp_dir("own-write-replaced");
    let path = dir.join("config.json");
    fs::write(&path, b"{ not json").unwrap();
    let (session, _) = load_durable(&path);
    save_to(&path, &session, Provenance::Fallback).unwrap();

    let mut elsewhere = registered();
    elsewhere.target_language = "ja-JP".to_string();
    write_atomic(&path, &elsewhere).unwrap();

    assert!(save_to(&path, &session, Provenance::Fallback).is_err());
    let LoadOutcome::Loaded(on_disk) = read_from(&path) else {
        panic!("the other writer's config should still load");
    };
    assert_eq!(on_disk.target_language, "ja-JP");
}
