use super::*;
use std::path::PathBuf;

const CUSTOM: &str = "meowcal_sub=warn";
const OTHER: &str = "tauri=info";
const MALFORMED: &str = "tauri=banana";

#[test]
fn the_first_valid_override_wins() {
    let (directive, rejected) = choose_filter_directive(Some(CUSTOM), Some(OTHER));
    assert_eq!(directive, CUSTOM);
    assert!(rejected.is_empty());
}

#[test]
fn a_malformed_override_falls_through_to_the_next() {
    let (directive, rejected) = choose_filter_directive(Some(MALFORMED), Some(OTHER));
    assert_eq!(directive, OTHER);
    assert_eq!(rejected.len(), 1);
    assert_eq!(rejected[0].0, MALFORMED);
}

#[test]
fn malformed_overrides_are_reported_but_never_used() {
    let (directive, rejected) = choose_filter_directive(Some(MALFORMED), None);
    assert_eq!(directive, DEFAULT_LOG_FILTER);
    assert_eq!(rejected.len(), 1);
}

#[test]
fn a_blank_override_is_skipped_not_rejected() {
    let (directive, rejected) = choose_filter_directive(Some("   "), Some(OTHER));
    assert_eq!(directive, OTHER);
    assert!(rejected.is_empty());
}

#[test]
fn with_no_overrides_the_default_filter_is_used() {
    let (directive, rejected) = choose_filter_directive(None, None);
    assert_eq!(directive, DEFAULT_LOG_FILTER);
    assert!(rejected.is_empty());
}

#[test]
fn the_chosen_directive_actually_selects_its_target() {
    let filter = EnvFilter::new(&choose_filter_directive(Some("meowcal_sub=debug"), None).0);
    assert_eq!(
        filter.max_level_hint(),
        Some(tracing::level_filters::LevelFilter::DEBUG)
    );
}

#[test]
fn an_explicit_override_is_a_real_choice_not_the_default() {
    // The default keeps its most verbose directive at `debug`; an override
    // of `tauri=off` must produce a genuinely stricter filter for the
    // override to mean anything.
    let default = EnvFilter::new(DEFAULT_LOG_FILTER);
    let overridden = EnvFilter::new(&choose_filter_directive(Some("tauri=off"), None).0);
    assert_ne!(default.max_level_hint(), overridden.max_level_hint());
    assert_eq!(
        overridden.max_level_hint(),
        Some(tracing::level_filters::LevelFilter::OFF)
    );
}

#[test]
fn a_custom_log_dir_wins_over_appdata() {
    assert_eq!(
        choose_log_dir(
            Some("C:\\logs"),
            Some("C:\\Users\\tester\\AppData\\Roaming"),
            AppProfile::Production,
        ),
        PathBuf::from("C:\\logs")
    );
}

#[test]
fn a_blank_custom_log_dir_falls_back_to_appdata() {
    assert_eq!(
        choose_log_dir(
            Some("   "),
            Some("C:\\Users\\tester\\AppData\\Roaming"),
            AppProfile::Production,
        ),
        PathBuf::from("C:\\Users\\tester\\AppData\\Roaming")
            .join("com.meowcal.sub")
            .join("logs")
    );
}

#[test]
fn appdata_logs_land_under_the_app_folder() {
    assert_eq!(
        choose_log_dir(
            None,
            Some("C:\\Users\\tester\\AppData\\Roaming"),
            AppProfile::Production,
        ),
        PathBuf::from("C:\\Users\\tester\\AppData\\Roaming")
            .join("com.meowcal.sub")
            .join("logs")
    );
}

#[test]
fn without_appdata_the_relative_logs_dir_is_used() {
    assert_eq!(
        choose_log_dir(None, None, AppProfile::Production),
        PathBuf::from("logs")
    );
}

#[test]
fn a_blank_appdata_is_passed_through_unchanged() {
    assert_eq!(
        choose_log_dir(None, Some("   "), AppProfile::Production),
        PathBuf::from("   ").join("com.meowcal.sub").join("logs")
    );
}

#[test]
fn development_logs_use_the_development_namespace() {
    assert_eq!(
        choose_log_dir(
            None,
            Some("C:\\Users\\tester\\AppData\\Roaming"),
            AppProfile::Development,
        ),
        PathBuf::from("C:\\Users\\tester\\AppData\\Roaming")
            .join("com.meowcal.sub.dev")
            .join("logs")
    );
}

#[test]
fn development_without_appdata_keeps_logs_separate() {
    assert_eq!(
        choose_log_dir(None, None, AppProfile::Development),
        PathBuf::from("com.meowcal.sub.dev").join("logs")
    );
}

#[test]
fn marker_uses_runtime_identity_not_rust_build_profile() {
    assert_eq!(label_for_identifier("com.meowcal.sub.dev"), "dev");
    assert_eq!(label_for_identifier("com.meowcal.sub.store.dev"), "dev");
    assert_eq!(label_for_identifier("com.meowcal.sub"), "prod");
}

#[cfg(windows)]
#[test]
fn a_session_log_in_use_can_be_read_but_not_deleted() -> std::io::Result<()> {
    use std::io::Write;
    let path = std::env::temp_dir().join(format!("meowcal-log-{}.log", uuid::Uuid::new_v4()));
    let mut log = open_session_log(&path)?;
    log.write_all(b"line")?;
    assert_eq!(std::fs::read(&path)?, b"line");
    assert!(std::fs::remove_file(&path).is_err());
    log.write_all(b" two")?;
    drop(log);
    assert_eq!(std::fs::read(&path)?, b"line two");
    std::fs::remove_file(path)
}
