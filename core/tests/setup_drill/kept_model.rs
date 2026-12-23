//! The model is downloaded, but setup stops before it is installed.
use crate::drill::{Drill, PRIMARY};
use crate::server::Reply;

const FILE: &[Reply] = &[Reply::File];

#[test]
fn the_downloaded_model_survives_an_end_during_the_engine_check() {
    for killed in [true, false] {
        let drill = Drill::new("check-ended", FILE, FILE);
        drill.engine_mode("mute");
        let mut core = drill.core();
        core.install_until(|line| line.starts_with("Warming up"))
            .failed("DRILL_STOPPED");
        if killed {
            core.kill();
        } else {
            core.close();
        }
        drill.engine_mode("");
        drill.install().installed();
        assert_eq!(drill.server.ranges(PRIMARY).len(), 1);
    }
}

#[test]
fn the_downloaded_model_survives_an_engine_that_translates_badly() {
    let drill = Drill::new("check-failed", FILE, FILE);
    drill.engine_mode("wrong");
    let mut core = drill.core();
    core.install().failed("ENGINE_SAMPLE_TRANSLATION_FAILED");
    drill.engine_mode("");
    core.install().installed();
    assert_eq!(drill.server.ranges(PRIMARY).len(), 1);
}

#[test]
fn a_saved_model_that_was_damaged_since_is_downloaded_again() {
    let drill = Drill::new("candidate-damaged", FILE, FILE);
    let candidate = drill.installed_model().with_extension("gguf.candidate");
    drill.put(&candidate, &vec![0; drill.model().len()]);
    drill.install().installed();
    assert_eq!(drill.server.ranges(PRIMARY).len(), 1);
    assert!(!candidate.exists());
}

#[test]
fn the_downloaded_model_survives_a_failure_to_record_the_install() {
    let drill = Drill::new("record-failed", FILE, FILE);
    let blocked = drill.root().join("install-state.v1.json.part");
    std::fs::create_dir_all(&blocked).unwrap();
    drill.install().failed("ENGINE_STATE_WRITE");
    std::fs::remove_dir(&blocked).unwrap();
    drill.install().installed();
    assert_eq!(drill.server.ranges(PRIMARY).len(), 1);
}

/// Root can read the file anyway; the run then only proves that setup finishes.
#[cfg(unix)]
#[test]
fn a_saved_model_that_cannot_be_read_is_downloaded_again() {
    use std::os::unix::fs::PermissionsExt;
    let drill = Drill::new("candidate-unreadable", FILE, FILE);
    let candidate = drill.installed_model().with_extension("gguf.candidate");
    drill.put(&candidate, drill.model());
    std::fs::set_permissions(&candidate, std::fs::Permissions::from_mode(0o000)).unwrap();
    drill.install().installed();
}
