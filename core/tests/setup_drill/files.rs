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
