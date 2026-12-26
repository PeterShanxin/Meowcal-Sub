//! The download works, but the engine does not.
use crate::drill::{Drill, PRIMARY};
use crate::server::Reply;

const FILE: &[Reply] = &[Reply::File];
const UNAVAILABLE: &str =
    "The existing translation runtime is ready; Snapdragon acceleration is unavailable.";

#[test]
fn optional_install_timeout_reports_unavailable_and_keeps_translation() {
    let drill = Drill::new("optional-install", FILE, FILE);
    drill.engine_mode("stall-install");
    let outcome = drill.install().installed();
    assert!(outcome.said("Acceleration 2/2: 100%"));
    assert!(outcome.said(UNAVAILABLE), "{outcome:#?}");
}

#[test]
fn optional_calibration_timeout_keeps_the_installed_component() {
    let drill = Drill::new("optional-calibration", FILE, FILE);
    drill.engine_mode("stall-calibration");
    let outcome = drill.install().installed();
    assert!(outcome.said("Automatic trial: 1/2"));
    assert!(!outcome.said(UNAVAILABLE), "{outcome:#?}");
    assert_eq!(outcome.result.unwrap()["downloads"]["accelerationBytes"], 0);
}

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
