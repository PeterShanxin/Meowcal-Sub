//! No native profiles, listeners or network requests. All state is scoped to
//! a throwaway directory and every send goes through an injected fake.
mod installations;
mod privacy;
mod unsaved;

use super::super::{
    fixture,
    record::{Architecture, Channel, FallbackReason, ReaderRef, Record},
    store,
};
use super::*;
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use uuid::Uuid;

const DAY: Duration = Duration::from_secs(24 * 60 * 60);

fn record() -> Record {
    let mut record = fixture();
    record.channel = Channel::Direct;
    record.architecture = Architecture::Arm64;
    record.app_version = env!("CARGO_PKG_VERSION").into();
    record.source_tag = "ru".into();
    record.actual_reader = ReaderRef::parse("pack:eslav");
    record
}

fn sandbox() -> impl std::ops::Deref<Target = Files> {
    let state = std::env::temp_dir().join(format!("meowcal-usage-{}", Uuid::new_v4()));
    fs::create_dir(&state).unwrap();
    let files = Files {
        logs: state.join("logs"),
        state,
        channel: Channel::Direct,
        unsaved: Arc::default(),
    };
    scopeguard::guard(files, |files| fs::remove_dir_all(files.state).unwrap())
}

fn save(files: &Files, session: u64) -> PathBuf {
    let started = SystemTime::now();
    let file = store::file_in(&files.logs, "usage-test", session);
    let mut current = record();
    current.channel = files.channel;
    store::persist(&file, &current).unwrap();
    files.enroll(Some(&file), &current, started).unwrap();
    file
}

#[test]
fn receiver_fixture_matches_the_exact_allowlist_and_bucket_boundaries() {
    let expected: Value = serde_json::from_str(include_str!(
        "../../../../services/feedback/usage-example.v2.json"
    ))
    .unwrap();
    let sessions: Vec<_> = [
        Some(499),
        Some(500),
        Some(1000),
        Some(2000),
        Some(4000),
        Some(8000),
        None,
    ]
    .into_iter()
    .enumerate()
    .map(|(i, latency)| {
        let mut current = record();
        current.app_version = "0.16.0".into();
        current.latency.end_to_end_ms = latency;
        current.error_counts.insert("PRIVATE_TOKEN".into(), 42);
        if i == 0 {
            current.error_counts.insert("OCR_FAILED".into(), 900);
        }
        current.fallback_reasons = vec![FallbackReason::PackMissing, FallbackReason::InitFailed];
        (format!("local-key-{i}"), current)
    })
    .collect();
    let id = Uuid::parse_str(expected["summary"].as_str().unwrap()).unwrap();
    let batch = summary::Batch::build(id, sessions.iter().map(|(k, v)| (k, v))).unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&batch.body).unwrap(),
        expected
    );
    assert_eq!(batch.keys.len(), 7);
    let v4: Value = serde_json::from_str(include_str!(
        "../../../../services/feedback/usage-example.v4.json"
    ))
    .unwrap();
    let contribution: installation::Contribution =
        serde_json::from_value(v4["contribution"].clone()).unwrap();
    let batch = summary::Batch::build_with_contribution(
        Uuid::parse_str(v4["summary"].as_str().unwrap()).unwrap(),
        sessions.iter().map(|(k, v)| (k, v)),
        Some(&contribution),
    )
    .unwrap();
    assert_eq!(serde_json::from_str::<Value>(&batch.body).unwrap(), v4);
}

#[test]
fn untrusted_fields_are_never_copied_from_a_local_file() {
    let files = sandbox();
    let (cancel, _) = watch::channel(());
    choose(&files, &cancel, true).unwrap();
    let file = save(&files, 1);
    let mut bad = record();
    bad.actual_reader = ReaderRef::parse("pack:private-user-name");
    store::persist(&file, &bad).unwrap();
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    bad = record();
    bad.target_tag = "bogus-name".into();
    store::persist(&file, &bad).unwrap();
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    bad = record();
    bad.app_version = "0.16.0-local".into();
    store::persist(&file, &bad).unwrap();
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    fs::write(&file, b"invalid json").unwrap();
    save(&files, 2);
    let preview = files.preview(SystemTime::now()).unwrap().unwrap();
    assert!(!preview.contains("fictional-model"));
    assert!(preview.contains("TRANSLATION_TIMEOUT"));
    assert!(!preview.contains("local-key"));
}

#[test]
fn limits_apply_before_creating_the_request() {
    let mut current = record();
    let rows: Vec<_> = (0..300)
        .map(|i| {
            current.app_version = format!("1.1.{i}");
            (i.to_string(), current.clone())
        })
        .collect();
    let batch = summary::Batch::build(Uuid::new_v4(), rows.iter().map(|(k, v)| (k, v))).unwrap();
    assert!(batch.body.len() <= 65_536);
    assert!((1..=256).contains(&batch.keys.len()));
    assert!(summary::Batch::build(Uuid::nil(), rows.iter().map(|(k, v)| (k, v))).is_none());
}

#[test]
fn the_build_gate_is_closed_until_deployment_and_store_disclosure() {
    use AppProfile::*;
    let destination_for = |profile: AppProfile, deployed, disclosed| {
        destination(
            profile,
            profile.identifier(),
            "https://example.test",
            deployed,
            disclosed,
        )
    };
    for profile in [Production, Portable, Store] {
        assert!(destination_for(profile, false, true).is_none());
        assert_eq!(
            destination_for(profile, true, true).unwrap().as_str(),
            "https://example.test/v2/usage"
        );
        assert_eq!(
            destination_for(profile, true, false).is_none(),
            profile == Store
        );
    }
    for profile in [Development, StoreDevelopment] {
        assert!(destination_for(profile, true, true).is_none());
    }
    for origin in [
        "",
        "http://example.test",
        "https://example.test/path",
        "https://user@example.test",
    ] {
        assert!(destination(Production, Production.identifier(), origin, true, true).is_none());
    }
    assert!(destination(
        Production,
        Development.identifier(),
        "https://example.test",
        true,
        true
    )
    .is_none());
}

#[test]
fn only_an_eligible_prompt_claims_the_one_time_question() {
    let files = sandbox();
    assert!(!status(&files, false, true).unwrap().ask);
    assert!(!status(&files, true, false).unwrap().ask);
    assert!(status(&files, true, true).unwrap().ask);
    assert!(!status(&files, true, false).unwrap().enabled);
    assert!(notice_shown(&files).unwrap());
    let next = status(&files, true, true).unwrap();
    assert!(!next.ask && next.enabled && next.installation_consent);
}

#[tokio::test]
async fn default_off_even_after_preview_and_malformed_consent_fails_closed() {
    let files = sandbox();
    let (cancel, _) = watch::channel(());
    save(&files, 1);
    let now = SystemTime::now();
    assert!(files.preview(now).unwrap().is_none());
    deliver(files.clone(), cancel.subscribe(), now, |_| async {
        panic!("sent while off")
    })
    .await
    .unwrap();
    fs::write(files.state.join("usage-v2.json"), b"broken").unwrap();
    assert!(deliver(files.clone(), cancel.subscribe(), now, |_| async {
        panic!("sent without consent")
    })
    .await
    .is_err());
}

#[tokio::test]
async fn preview_matches_send_and_each_session_counts_once_after_restart() {
    for channel in [Channel::Direct, Channel::Store, Channel::Portable] {
        let sandbox = sandbox();
        let files = Files {
            channel,
            ..sandbox.clone()
        };
        let (cancel, _) = watch::channel(());
        choose(&files, &cancel, true).unwrap();
        let first = save(&files, 1);
        let now = SystemTime::now() + Duration::from_secs(2);
        let preview = files.preview(now).unwrap().unwrap();
        save(&files, 2);
        let mut sent = None;
        deliver(files.clone(), cancel.subscribe(), now, |body| {
            sent = Some(body);
            async { Outcome::Settled }
        })
        .await
        .unwrap();
        assert_eq!(sent.unwrap(), preview);
        assert!(first.exists());
        let next = files.preview(now).unwrap().unwrap();
        assert_ne!(next, preview);
        let json: Value = serde_json::from_str(&next).unwrap();
        assert_eq!(
            json["sessions"][0]["latency"],
            serde_json::json!([0, 1, 0, 0, 0, 0, 0])
        );
        // A fresh cancellation channel models a new process.
        let (restart, _) = watch::channel(());
        // A nanosecond rounds away on Windows file-time clocks.
        let early = now + DAY - Duration::from_millis(1);
        assert!(early < now + DAY);
        deliver(files.clone(), restart.subscribe(), early, |_| async {
            panic!("second send")
        })
        .await
        .unwrap();
        // An unattempted preview is refreshed at the UTC day boundary.
        // Its session data is unchanged; the new date gets its own first flags.
        let refreshed = files.preview(now + DAY).unwrap().unwrap();
        assert_ne!(refreshed, next);
        let refreshed_json: Value = serde_json::from_str(&refreshed).unwrap();
        assert_eq!(refreshed_json["sessions"], json["sessions"]);
        assert_eq!(json["contribution"]["firstDay"], false);
        assert_eq!(refreshed_json["contribution"]["firstDay"], true);
        assert_eq!(
            refreshed_json["contribution"]["dayErrors"],
            serde_json::json!(["TRANSLATION_TIMEOUT"])
        );
        let old_day = json["contribution"]["day"].as_str().unwrap();
        let new_day = refreshed_json["contribution"]["day"].as_str().unwrap();
        assert_ne!(old_day, new_day);
        assert_eq!(
            refreshed_json["contribution"]["firstMonth"],
            old_day[..7] != new_day[..7]
        );
        deliver(
            files.clone(),
            restart.subscribe(),
            now + DAY,
            |body| async move {
                assert_eq!(body, refreshed);
                Outcome::Settled
            },
        )
        .await
        .unwrap();
        assert!(files.preview(now + DAY).unwrap().is_none());
    }
}

#[tokio::test]
async fn turning_off_drops_an_in_flight_send_and_preserves_feedback() {
    let files = sandbox();
    let (cancel, _) = watch::channel(());
    choose(&files, &cancel, true).unwrap();
    let file = save(&files, 1);
    let now = SystemTime::now();
    assert!(files.preview(now).unwrap().is_some());
    let (began, started) = tokio::sync::oneshot::channel();
    let task = tokio::spawn(deliver(
        files.clone(),
        cancel.subscribe(),
        now,
        |_| async move {
            began.send(()).unwrap();
            std::future::pending::<Outcome>().await
        },
    ));
    started.await.unwrap();
    let profile = files.clone();
    let sender = cancel.clone();
    blocking(move || choose(&profile, &sender, false))
        .await
        .unwrap();
    tokio::time::timeout(Duration::from_secs(5), task)
        .await
        .unwrap()
        .unwrap()
        .unwrap();
    assert!(file.exists());
    assert!(store::latest(&files.logs, now).is_some());
    assert!(!status(&files, true, true).unwrap().enabled);
    assert!(files.reserve(now + DAY).unwrap().is_none());
    choose(&files, &cancel, true).unwrap();
    assert!(files.preview(now + DAY).unwrap().is_none());
}

#[tokio::test]
async fn lost_response_retries_identical_bytes_and_expiration_stops_retries() {
    let files = sandbox();
    let (cancel, _) = watch::channel(());
    choose(&files, &cancel, true).unwrap();
    save(&files, 1);
    let now = SystemTime::now() + Duration::from_secs(2);
    let preview = files.preview(now).unwrap().unwrap();
    deliver(files.clone(), cancel.subscribe(), now, |_| async {
        Outcome::Retry
    })
    .await
    .unwrap();
    save(&files, 2);
    assert!(files.reserve(now).unwrap().is_none());
    assert_eq!(files.reserve(now + DAY).unwrap().unwrap().body, preview);
    assert!(files.reserve(now + store::RETENTION).unwrap().is_none());
    assert!(files.preview(now + store::RETENTION).unwrap().is_none());
}

#[tokio::test]
async fn native_request_has_exact_preview_bytes_and_no_identity_headers() {
    let files = sandbox();
    let (cancel, _) = watch::channel(());
    choose(&files, &cancel, true).unwrap();
    save(&files, 1);
    let now = SystemTime::now();
    let preview = files.preview(now).unwrap().unwrap();
    let body = files.reserve(now).unwrap().unwrap().body;
    let client = Client::builder().no_proxy().build().unwrap();
    let url = Url::parse("https://example.test/v2/usage").unwrap();
    let pending = request(&client, url, body).unwrap();
    assert_eq!(pending.method(), reqwest::Method::POST);
    assert_eq!(pending.url().path(), "/v4/usage");
    assert_eq!(pending.headers().len(), 2);
    assert_eq!(pending.headers()["Content-Type"], "application/json");
    assert_eq!(
        pending.headers()["Content-Length"],
        preview.len().to_string()
    );
    assert_eq!(
        pending.body().unwrap().as_bytes().unwrap(),
        preview.as_bytes()
    );
}

#[test]
fn concurrent_startups_only_reserve_one_send() {
    let files = sandbox();
    let (cancel, _) = watch::channel(());
    choose(&files, &cancel, true).unwrap();
    save(&files, 1);
    let now = SystemTime::now();
    let queue = files.clone();
    let first = std::thread::spawn(move || queue.reserve(now).unwrap());
    let second = files.reserve(now).unwrap();
    assert_ne!(first.join().unwrap().is_some(), second.is_some());
}

#[test]
fn no_recount_when_a_received_record_is_temporarily_missing() {
    let files = sandbox();
    let (cancel, _) = watch::channel(());
    choose(&files, &cancel, true).unwrap();
    let first = save(&files, 1);
    let now = SystemTime::now();
    let attempt = files.reserve(now).unwrap().unwrap();
    files
        .update(|ledger| {
            ledger.finish(attempt.id);
            Ok(())
        })
        .unwrap();
    let hidden = first.with_extension("tmp");
    fs::rename(&first, &hidden).unwrap();
    assert!(files.preview(now).unwrap().is_none());
    fs::rename(&hidden, &first).unwrap();
    assert!(files.reserve(now + DAY).unwrap().is_none());
}
