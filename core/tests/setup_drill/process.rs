//! Core or the app ends while setup runs.
use crate::drill::{Drill, PRIMARY};
use crate::server::Reply;

const FILE: &[Reply] = &[Reply::File];

fn half_downloaded(line: &str) -> bool {
    line == "Model download waiting for data."
}

#[test]
fn setup_resumes_after_core_is_killed_or_the_app_closes() {
    for killed in [true, false] {
        let drill = Drill::new("ended", &[Reply::StallAfter(150_000), Reply::File], FILE);
        let mut core = drill.core();
        core.install_until(half_downloaded).failed("DRILL_STOPPED");
        if killed {
            core.kill();
        } else {
            core.close();
        }
        drill.install().installed();
        let ranges = drill.server.ranges(PRIMARY);
        assert_eq!(ranges.len(), 2, "{ranges:?}");
        assert!(ranges[1].is_some(), "{ranges:?}");
    }
}

#[test]
fn an_engine_that_translates_badly_is_reported_and_can_be_retried() {
    let drill = Drill::new("engine", FILE, FILE);
    drill.engine_mode("wrong");
    let mut core = drill.core();
    core.install().failed("ENGINE_SAMPLE_TRANSLATION_FAILED");
    drill.engine_mode("");
    core.install().installed();
}
