//! A Core update brings another runtime with the same engine program.
use crate::drill::{Drill, PRIMARY};
use crate::server::Reply;

const FILE: &[Reply] = &[Reply::File];

#[test]
fn an_update_replaces_the_runtime_without_asking_for_setup_again() {
    let mut drill = Drill::new("runtime-update", FILE, FILE);
    drill.install().installed();
    // Every Core version has its own folder, so this is the earlier Core's.
    let version = drill.root().parent().unwrap().to_owned();
    let earlier = version.with_file_name("0.0.1");
    std::fs::rename(&version, &earlier).unwrap();

    drill.bundle_library(b"replacement");
    let mut core = drill.core();
    assert_eq!(core.status()["installed"], true);
    assert_eq!(core.ready().result.unwrap()["ready"], true);
    assert_eq!(
        std::fs::read(drill.installed_library()).unwrap(),
        b"replacement"
    );
    assert_eq!(drill.server.ranges(PRIMARY).len(), 1);
}

#[test]
fn a_library_left_from_another_runtime_is_replaced() {
    let mut drill = Drill::new("runtime-left", FILE, FILE);
    drill.install().installed();
    drill.bundle_library(b"replacement");
    assert_eq!(drill.core().ready().result.unwrap()["ready"], true);
    assert_eq!(
        std::fs::read(drill.installed_library()).unwrap(),
        b"replacement"
    );

    // The program is intact, but the old library came back.
    std::fs::write(drill.installed_library(), b"library").unwrap();
    assert_eq!(drill.core().ready().result.unwrap()["ready"], true);
    assert_eq!(
        std::fs::read(drill.installed_library()).unwrap(),
        b"replacement"
    );
    assert_eq!(drill.server.ranges(PRIMARY).len(), 1);
}
