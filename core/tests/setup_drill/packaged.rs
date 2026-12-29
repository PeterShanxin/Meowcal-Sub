//! Core inside a Store package: the engine runs from the package folder.
use crate::drill::{Drill, PRIMARY};
use crate::server::Reply;

const FILE: &[Reply] = &[Reply::File];

#[test]
fn a_packaged_engine_is_never_unpacked_and_survives_a_restart() {
    let mut drill = Drill::new("packaged", FILE, FILE);
    let engine = drill.package_engine();
    let mut core = drill.core();
    core.install().installed();
    let status = core.ready().result.unwrap();
    assert_eq!(status["ready"], true);
    assert_eq!(status["downloads"]["runtimeBundled"], true);
    assert!(drill.installed_model().is_file());
    assert!(!drill.root().join("runtime").exists());
    core.close();

    // The next start finds the installation without another download.
    let mut core = drill.core();
    let status = core.ready().result.unwrap();
    assert_eq!(status["installed"], true);
    assert_eq!(status["ready"], true);
    assert_eq!(drill.server.ranges(PRIMARY).len(), 1);
    core.close();

    // Core must not replace a file that only Windows may write.
    drill.put(&engine, b"damaged");
    let mut core = drill.core();
    core.ready().failed("CORE_PROGRAM_PACKAGED");
    core.install().failed("CORE_PROGRAM_PACKAGED");
    assert!(!drill.root().join("runtime").exists());
    assert_eq!(std::fs::read(&engine).unwrap(), b"damaged");
}
