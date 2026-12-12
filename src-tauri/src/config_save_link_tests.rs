use super::{registered, scratch_in};
use crate::config::AppConfig;
use crate::config_save::{save_to, write_atomic, Provenance};
use crate::config_store::{backup_path, read_from, LoadOutcome};
use std::fs;
use std::io::Write;
#[cfg(windows)]
use std::path::Path;
use std::path::PathBuf;

#[cfg(windows)]
fn cross_volume_probe(dir: &Path, storage: &Path) -> bool {
    let probe = dir.join("probe");
    let moved = storage.join("probe");
    fs::write(&probe, b"control").unwrap();
    match fs::rename(&probe, &moved) {
        Err(error) if error.raw_os_error() == Some(17) => true,
        Err(error) => panic!("volume probe failed: {error}"),
        Ok(()) => {
            fs::remove_file(moved).unwrap();
            false
        }
    }
}

#[test]
fn linked_settings_and_backup_are_replaced_at_their_destinations() {
    #[cfg(unix)]
    use std::os::unix::fs::symlink as link;
    #[cfg(windows)]
    use std::os::windows::fs::symlink_file as link;

    // RUNNER_TEMP and the Windows user temp directory can be on different volumes.
    let base = std::env::var_os("RUNNER_TEMP")
        .map(PathBuf::from)
        .filter(|p| cfg!(windows) && p.is_dir())
        .unwrap_or_else(std::env::temp_dir);
    let profile = std::env::var_os("LOCALAPPDATA")
        .map(|p| PathBuf::from(p).join("Temp"))
        .filter(|p| cfg!(windows) && p.is_dir())
        .unwrap_or_else(std::env::temp_dir);
    let dir = scratch_in(&profile, "linked");
    let storage = scratch_in(&base, "target");
    #[cfg(windows)]
    let cross_volume = cross_volume_probe(&dir, &storage);
    let path = dir.join("config.json");
    let backup = backup_path(&path);
    let real = storage.join("settings.json");
    let copy = storage.join("backup.json");
    write_atomic(&real, &AppConfig::default()).unwrap();
    fs::write(&copy, b"{}").unwrap();
    if let Err(error) = link(&real, &path) {
        if cfg!(windows) && error.raw_os_error() == Some(1314) {
            writeln!(
                std::io::stderr(),
                "Config links skipped because Windows denied symlink creation (1314)"
            )
            .unwrap();
            return;
        }
        panic!("{error}");
    }
    link(&copy, &backup).unwrap();
    save_to(&path, &registered(), Provenance::Authoritative).unwrap();
    assert!(path.is_symlink() && backup.is_symlink());
    assert_eq!(fs::read(&real).unwrap(), fs::read(&copy).unwrap());
    let LoadOutcome::Loaded(saved) = read_from(&real) else {
        panic!("missing settings")
    };
    assert!(saved.translation.local_engine.managed_runtime.is_some());
    assert_eq!(fs::read_dir(storage.as_path()).unwrap().count(), 2);

    // A missing target must not be silently replaced with an unrelated new file.
    fs::remove_file(real).unwrap();
    assert!(write_atomic(&path, &AppConfig::default()).is_err());
    assert!(path.is_symlink());

    #[cfg(windows)]
    {
        let folder = dir.join("profile");
        let target = storage.join("profile");
        fs::create_dir(&target).unwrap();
        std::os::windows::fs::symlink_dir(&target, &folder).unwrap();
        let settings = folder.join("config.json");
        save_to(&settings, &AppConfig::default(), Provenance::Authoritative).unwrap();
        save_to(&settings, &registered(), Provenance::Authoritative).unwrap();
        assert!(folder.is_symlink());
        let file = target.join("config.json");
        assert_eq!(
            fs::read(&file).unwrap(),
            fs::read(backup_path(&file)).unwrap()
        );
        assert!(crate::config_store::load_durable(&file)
            .0
            .translation
            .local_engine
            .managed_runtime
            .is_some());
        let evidence = if cross_volume {
            "direct rename returned Windows error 17, cross-volume file and directory links passed"
        } else {
            "same-volume links passed, cross-volume check skipped"
        };
        writeln!(std::io::stderr(), "Config save test, {evidence}").unwrap();
    }
}
