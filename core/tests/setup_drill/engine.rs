//! The download works, but the engine does not.
use crate::drill::{Drill, PRIMARY};
use crate::server::Reply;

const FILE: &[Reply] = &[Reply::File];

#[test]
fn an_engine_fault_is_named_and_keeps_the_downloaded_model() {
    for (mode, code) in [
        ("exit", "ENGINE_START_FAILED"),
        ("mute", "ENGINE_START_TIMEOUT"),
        ("wrong", "ENGINE_SAMPLE_TRANSLATION_FAILED"),
    ] {
        let drill = Drill::new(mode, FILE, FILE);
        drill.engine_mode(mode);
        let mut core = drill.core();
        core.install().failed(code);
        drill.engine_mode("");
        core.install().installed();
        assert_eq!(drill.server.ranges(PRIMARY).len(), 1, "{mode}");
    }
}
