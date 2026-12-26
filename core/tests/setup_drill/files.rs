//! Faults in the folder that holds the engine and the model.
use crate::drill::{Drill, PRIMARY};
use crate::server::Reply;

const FILE: &[Reply] = &[Reply::File];

#[test]
fn too_little_disk_space_stops_before_the_download() {
    let mut drill = Drill::new("preflight-disk", FILE, FILE);
    drill.require_free_disk(u64::MAX);
    let outcome = drill.install();
    outcome.failed("ENGINE_DISK_SPACE");
    assert!(drill.server.ranges(PRIMARY).is_empty());
    drill.require_free_disk(0);
    drill.install().installed();
}

/// A file where Core needs a folder fails like a folder without permission,
/// on every host and for every account.
#[test]
fn a_folder_that_cannot_be_used_is_reported_and_recovers() {
    let drill = Drill::new("folder", FILE, FILE);
    for (blocked, code) in [
        (drill.storage(), "CORE_STORAGE_CREATE"),
        (drill.root().join("models"), "ENGINE_CREATE_MODEL_DIR"),
    ] {
        drill.put(&blocked, b"not a folder");
        drill.install().failed(code);
        std::fs::remove_file(&blocked).unwrap();
    }
    let partial = drill.primary_partial();
    std::fs::create_dir_all(&partial).unwrap();
    drill.install().failed("ENGINE_PARTIAL_OPEN");
    std::fs::remove_dir(&partial).unwrap();
    drill.install().installed();
}

/// Windows refuses to move a file that another program holds, or a folder with
/// such a file. Security software does that to new files for a moment.
#[cfg(windows)]
mod held {
    use super::*;
    use std::fs::File;
    use std::os::windows::fs::OpenOptionsExt;
    use std::path::Path;
    use std::time::Duration;

    const SHARE_NOTHING: u32 = 0;
    const SHARE_READ: u32 = 1;

    fn hold(file: &Path, share: u32) -> File {
        File::options()
            .read(true)
            .share_mode(share)
            .open(file)
            .unwrap()
    }

    fn hold_installed_model(drill: &Drill) -> File {
        let model = drill.installed_model();
        drill.put(&model, b"an older file");
        hold(&model, SHARE_READ)
    }

    /// Longer than the engine check takes, shorter than Core's wait.
    fn release_later(held: File) {
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_secs(3));
            drop(held);
        });
    }

    #[test]
    fn a_file_that_another_program_holds_briefly_does_not_stop_setup() {
        let drill = Drill::new("held-briefly", FILE, FILE);
        let held = hold_installed_model(&drill);
        let mut core = drill.core();
        core.install_until(|line| line.starts_with("Warming up"))
            .failed("DRILL_STOPPED");
        release_later(held);
        core.finish().installed();
    }

    #[test]
    fn a_new_engine_that_is_being_scanned_does_not_stop_setup() {
        let drill = Drill::new("engine-held", FILE, FILE);
        let mut core = drill.core();
        core.install_until(|line| line.starts_with("Warming up"))
            .failed("DRILL_STOPPED");
        let folder = drill.root().join("runtime").join("drill.candidate");
        release_later(hold(&folder.join("llama-server.exe"), SHARE_READ));
        core.finish().installed();
    }

    #[test]
    fn a_file_that_stays_in_use_is_named_and_keeps_the_download() {
        let drill = Drill::new("held", FILE, FILE);
        let held = hold_installed_model(&drill);
        drill.install().failed("ENGINE_FILE_IN_USE");
        drop(held);
        drill.install().installed();
        assert_eq!(drill.server.ranges(PRIMARY).len(), 1);
    }

    #[test]
    fn a_saved_model_that_cannot_be_read_for_a_moment_is_not_thrown_away() {
        let drill = Drill::new("candidate-held", FILE, FILE);
        let candidate = drill.installed_model().with_extension("gguf.candidate");
        drill.put(&candidate, drill.model());
        release_later(hold(&candidate, SHARE_NOTHING));
        drill.install().installed();
        assert!(drill.server.ranges(PRIMARY).is_empty());
    }
}
