//! What a failed download says: the source and the cause.
use crate::drill::Drill;
use crate::server::Reply;

const FILE: &[Reply] = &[Reply::File];

/// A slow resolver can use up the drill's short connect limit first.
fn names_the_cause(message: &str) -> bool {
    message.contains("dns error") || message.contains("timed out")
}

#[test]
fn no_network_names_both_sources() {
    let mut drill = Drill::new("offline", FILE, FILE);
    drill.set_model_url("url", "http://primary.invalid/model".into());
    drill.set_model_url("fallbackUrl", "http://mirror.invalid/model".into());
    let outcome = drill.install();
    let message = outcome.failed("ENGINE_DOWNLOAD_REQUEST");
    assert!(message.contains("Model from primary.invalid"), "{message}");
    assert!(message.contains("Model from mirror.invalid"), "{message}");
    assert!(names_the_cause(message), "{message}");
}

#[test]
fn a_refusal_after_a_redirect_names_both_hosts_but_not_the_signed_address() {
    let drill = Drill::new("redirect-named", FILE, FILE);
    let model = drill.shared_model();
    let moved = drill
        .server
        .route("/moved?signature=private", &model, &[Reply::Status(403)]);
    let away = &[Reply::Redirect(moved.replace("127.0.0.1", "localhost"))];
    drill.sources(away, away);
    let outcome = drill.install();
    let message = outcome.failed("ENGINE_DOWNLOAD_HTTP");
    let named = "Model from 127.0.0.1 (redirected to localhost): 403";
    assert!(message.contains(named), "{message}");
    assert!(!message.contains("private"), "{message}");
}

#[test]
fn a_redirect_that_leads_nowhere_keeps_the_signed_address_out_of_the_message() {
    let away = &[Reply::Redirect(
        "http://redirect.invalid/model?signature=private".into(),
    )];
    let drill = Drill::new("redirect-dead", away, away);
    let outcome = drill.install();
    let message = outcome.failed("ENGINE_DOWNLOAD_REQUEST");
    assert!(message.contains("Model from 127.0.0.1:"), "{message}");
    assert!(names_the_cause(message), "{message}");
    assert!(!message.contains("private"), "{message}");
}

#[test]
fn a_damaged_file_names_its_source() {
    let drill = Drill::new("damaged-named", &[Reply::Status(404)], &[Reply::Damaged]);
    let outcome = drill.install();
    let message = outcome.failed("ENGINE_MODEL_INTEGRITY_MISMATCH");
    assert!(message.contains("Model from 127.0.0.1:"), "{message}");
    assert!(message.contains("; ENGINE_DOWNLOAD_HTTP: "), "{message}");
}

/// `/dev/full` accepts an open and answers every write with "no space left".
#[cfg(target_os = "linux")]
#[test]
fn a_drive_that_fills_up_says_so_and_setup_can_go_on() {
    let drill = Drill::new("disk-full", FILE, FILE);
    let partial = drill.primary_partial();
    std::fs::create_dir_all(partial.parent().unwrap()).unwrap();
    std::os::unix::fs::symlink("/dev/full", &partial).unwrap();
    drill.install().failed("ENGINE_DISK_SPACE");
    std::fs::remove_file(&partial).unwrap();
    drill.install().installed();
}
