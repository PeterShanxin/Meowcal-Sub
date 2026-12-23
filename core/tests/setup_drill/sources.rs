//! Faults between this PC and the two model sources.
use crate::drill::{unused_port, Drill, MIRROR, PRIMARY, SAMPLED_MODEL_BYTES};
use crate::server::Reply;
use std::time::Duration;

const SWITCHED: &str = "Model download trying another source.";
const FILE: &[Reply] = &[Reply::File];

#[test]
fn healthy_sources_install_the_model() {
    let drill = Drill::new("healthy", FILE, FILE);
    let outcome = drill.install().installed();
    assert!(!outcome.said(SWITCHED), "{outcome:#?}");
    assert_eq!(
        std::fs::read(drill.installed_model()).unwrap(),
        drill.model()
    );
}

#[test]
fn an_unresolved_primary_host_uses_the_mirror() {
    let mut drill = Drill::new("dns", FILE, FILE);
    drill.set_model_url("url", "http://primary.invalid/model".into());
    drill.install().installed();
}

#[test]
fn no_network_ends_with_an_error() {
    let mut drill = Drill::new("offline", FILE, FILE);
    drill.set_model_url("url", "http://primary.invalid/model".into());
    drill.set_model_url("fallbackUrl", "http://mirror.invalid/model".into());
    drill.install().failed("ENGINE_DOWNLOAD_REQUEST");
}

#[test]
fn a_refused_connection_uses_the_mirror() {
    let mut drill = Drill::new("refused", FILE, FILE);
    drill.set_model_url("url", format!("http://127.0.0.1:{}/model", unused_port()));
    drill.install().installed();
}

#[test]
fn a_silent_primary_uses_the_mirror() {
    let drill = Drill::new("silent", &[Reply::Silent], FILE);
    let outcome = drill.install().installed();
    assert!(outcome.took < Duration::from_secs(15), "{outcome:#?}");
}

#[test]
fn a_silent_network_ends_with_an_error() {
    let drill = Drill::new("all-silent", &[Reply::Silent], &[Reply::Silent]);
    drill.install().failed("ENGINE_DOWNLOAD_REQUEST");
}

#[test]
fn a_cut_connection_resumes_from_the_saved_part() {
    let drill = Drill::new("cut", &[Reply::CutAfter(100_000), Reply::File], FILE);
    drill.install().installed();
    let ranges = drill.server.ranges(PRIMARY);
    assert_eq!(ranges.len(), 2);
    assert!(ranges[1].is_some());
    assert!(drill.server.ranges(MIRROR).is_empty());
}

#[test]
fn a_refusing_primary_uses_the_mirror() {
    for status in [403, 404, 429, 500, 503] {
        let drill = Drill::new("status", &[Reply::Status(status)], FILE);
        let outcome = drill.install().installed();
        assert!(outcome.said(SWITCHED), "{status}: {outcome:#?}");
    }
}

#[test]
fn two_refusing_sources_report_their_status() {
    let drill = Drill::new("forbidden", &[Reply::Status(403)], &[Reply::Status(403)]);
    let outcome = drill.install();
    let message = outcome.failed("ENGINE_DOWNLOAD_HTTP");
    assert!(message.contains("403"), "{message}");
}

#[test]
fn a_redirect_is_followed() {
    let drill = Drill::new("redirect", FILE, FILE);
    let target = drill.server.route("/moved", &drill.shared_model(), FILE);
    drill.sources(&[Reply::Redirect(target)], &[Reply::Status(404)]);
    drill.install().installed();
}

#[test]
fn a_damaged_primary_uses_the_mirror() {
    let drill = Drill::new("damaged", &[Reply::Damaged], FILE);
    drill.install().installed();
}

#[test]
fn two_damaged_sources_fail_and_the_next_attempt_starts_clean() {
    let drill = Drill::new("both-damaged", &[Reply::Damaged], &[Reply::Damaged]);
    drill.install().failed("ENGINE_MODEL_INTEGRITY_MISMATCH");
    drill.sources(FILE, FILE);
    drill.install().installed();
    assert_eq!(drill.server.ranges(PRIMARY), [None]);
}

#[test]
fn sampled_sources_install_the_large_model() {
    let drill = Drill::sampled("sampled", FILE, FILE);
    drill.install().installed();
    assert_eq!(
        std::fs::metadata(drill.installed_model()).unwrap().len(),
        SAMPLED_MODEL_BYTES as u64
    );
}

#[test]
fn a_slow_only_source_still_finishes() {
    let drill = Drill::new("slow", &[Reply::Status(404)], &[Reply::Trickle(8 * 1024)]);
    drill.install().installed();
}

#[test]
fn a_source_that_ignores_the_resume_point_sends_the_whole_model() {
    let drill = Drill::new("ignore-range", &[Reply::IgnoreRange], &[Reply::Status(404)]);
    drill.put(&drill.primary_partial(), &drill.model()[..100_000]);
    drill.install().installed();
}
