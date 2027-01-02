//! Schema 5: what became of subtitle lines, the theme, and who sends them.
use super::super::super::record::Lines;
use super::super::theme::{Family, Origin, Theme};
use super::*;

const LINES: Lines = Lines {
    total: 100,
    recovered: 2,
    timeout: 1,
    failed: 0,
    behind: 0,
    not_ready: 0,
};
const THEME: Theme = Theme {
    family: Family::Classic,
    origin: Origin::Kept,
};

fn with_lines(lines: Option<Lines>) -> Record {
    Record { lines, ..record() }
}

fn enroll(files: &Files, session: u64, lines: Option<Lines>) {
    let started = SystemTime::now();
    let file = store::file_in(&files.logs, "usage-test", session);
    let current = with_lines(lines);
    store::persist(&file, &current).unwrap();
    files.enroll(Some(&file), &current, started).unwrap();
}

fn preview(files: &Files) -> Value {
    serde_json::from_str(&files.preview(SystemTime::now()).unwrap().unwrap()).unwrap()
}

fn share(files: &Files) {
    choose(files, &watch::channel(()).0, true).unwrap();
}

#[test]
fn the_receiver_example_is_built_from_records() {
    let expected: Value = serde_json::from_str(include_str!(
        "../../../../../services/feedback/usage-example.v5.json"
    ))
    .unwrap();
    let line = |timeout, failed, behind, not_ready| Lines {
        timeout,
        failed,
        behind,
        not_ready,
        ..LINES
    };
    let sessions: Vec<_> = [
        (Some(499), line(7, 0, 0, 0)),
        (Some(500), line(0, 1, 0, 2)),
        (Some(1000), line(0, 0, 5, 0)),
        (Some(2000), line(0, 0, 0, 0)),
        (Some(4000), line(0, 0, 0, 0)),
        (Some(8000), line(0, 0, 0, 0)),
        (None, line(0, 0, 0, 0)),
    ]
    .into_iter()
    .enumerate()
    .map(|(i, (latency, lines))| {
        let mut current = with_lines(Some(lines));
        current.app_version = "0.16.0".into();
        current.latency.end_to_end_ms = latency;
        if i == 0 {
            current.error_counts.insert("OCR_FAILED".into(), 1);
        }
        current.fallback_reasons = vec![FallbackReason::PackMissing];
        (i.to_string(), current)
    })
    .collect();
    let contribution = serde_json::from_value(expected["contribution"].clone()).unwrap();
    let details =
        serde_json::from_value(serde_json::json!({ "theme": expected["theme"] })).unwrap();
    let batch = summary::Batch::build_for(
        Uuid::parse_str(expected["summary"].as_str().unwrap()).unwrap(),
        sessions.iter().map(|(k, v)| (k, v)),
        Some(&contribution),
        Some(&details),
    )
    .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&batch.body).unwrap(),
        expected
    );
}

/// A profile as 0.20.1 left it. That version described schema 4.
fn from_0_20_1(choice: bool) -> impl std::ops::Deref<Target = Files> {
    let files = sandbox();
    *files.theme.lock().unwrap() = Some(THEME);
    let ledger = serde_json::json!({
        "choice": choice, "installationConsent": choice, "installationNoticeSeen": true,
        "enabledSince": choice.then(SystemTime::now), "lastAttempt": null, "pending": null,
        "eligible": {}
    });
    fs::write(
        files.state.join("usage-v2.json"),
        serde_json::to_vec(&ledger).unwrap(),
    )
    .unwrap();
    files
}

/// The terms on disk, which a later version reads to know whether it may only announce a change.
fn agreed_terms(files: &Files) -> u64 {
    let ledger: Value =
        serde_json::from_slice(&fs::read(files.state.join("usage-v2.json")).unwrap()).unwrap();
    ledger["agreedTerms"].as_u64().unwrap()
}

#[test]
fn sharing_from_0_20_1_gains_lines_and_the_theme_only_by_agreeing() {
    let files = from_0_20_1(true);
    // Every launch without an answer leaves it at that, whatever Home shows.
    for session in 1..=2 {
        let before = status(&files, true, Some(Surface::Home)).unwrap();
        assert!(before.enabled && before.installation_consent);
        assert!(!before.lines_consent && !before.ask);
        enroll(&files, session, Some(LINES));
        let body = preview(&files);
        assert_eq!(body["schema"], 4);
        assert!(body.get("theme").is_none() && body["sessions"][0].get("lines").is_none());
    }
    assert_eq!(agreed_terms(&files), 0);

    share(&files);
    assert_eq!(agreed_terms(&files), 1);
    assert!(status(&files, true, None).unwrap().lines_consent);
    // The sessions counted under the earlier answer are not sent in the new scope.
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    enroll(&files, 3, Some(LINES));
    let body = preview(&files);
    assert_eq!(body["schema"], 5);
    assert_eq!(body["theme"]["family"], "classic");
    assert_eq!(body["theme"]["origin"], "kept");
    assert_eq!(body["sessions"][0]["lines"]["total"], 100);
}

#[test]
fn turning_sharing_off_also_withdraws_the_terms() {
    for agreed in [false, true] {
        let files = from_0_20_1(true);
        if agreed {
            share(&files);
        }
        choose(&files, &watch::channel(()).0, false).unwrap();
        assert_eq!(agreed_terms(&files), 0);
        let off = status(&files, true, Some(Surface::Home)).unwrap();
        assert!(!off.enabled && !off.lines_consent && !off.ask);
        enroll(&files, 1, Some(LINES));
        assert!(files.preview(SystemTime::now()).unwrap().is_none());
    }
}

#[test]
fn who_declined_earlier_accepts_the_terms_by_turning_sharing_on() {
    let files = from_0_20_1(false);
    enroll(&files, 1, Some(LINES));
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    share(&files);
    assert_eq!(agreed_terms(&files), 1);
    enroll(&files, 2, Some(LINES));
    assert_eq!(preview(&files)["schema"], 5);
}

#[test]
fn nothing_is_sent_while_sharing_is_off() {
    let files = sandbox();
    *files.theme.lock().unwrap() = Some(THEME);
    enroll(&files, 1, Some(LINES));
    assert!(files.reserve(SystemTime::now()).unwrap().is_none());
    share(&files);
    enroll(&files, 2, Some(LINES));
    choose(&files, &watch::channel(()).0, false).unwrap();
    assert!(files.reserve(SystemTime::now()).unwrap().is_none());
}

#[test]
fn sessions_add_up_and_one_that_translates_all_text_adds_no_lines() {
    let files = sandbox();
    share(&files);
    let bad = Lines {
        total: 10,
        behind: 4,
        recovered: 0,
        ..LINES
    };
    enroll(&files, 1, Some(LINES));
    enroll(&files, 2, Some(bad));
    enroll(&files, 3, None);
    enroll(&files, 4, Some(Lines::default()));
    let body = preview(&files);
    assert_eq!(body["theme"], Value::Null);
    assert_eq!(
        body["sessions"][0]["lines"],
        serde_json::json!({
            "total": 110, "recovered": 2, "missedSessions": 2,
            "missed": { "timeout": 2, "failed": 0, "behind": 4, "notReady": 0 }
        })
    );
}

#[test]
fn a_retry_repeats_the_theme_that_was_reported_first() {
    let files = sandbox();
    share(&files);
    *files.theme.lock().unwrap() = Some(THEME);
    enroll(&files, 1, Some(LINES));
    let now = SystemTime::now();
    let sent = files.reserve(now).unwrap().unwrap();
    *files.theme.lock().unwrap() = None;
    // A new process reads the same state from disk.
    let retry = files.reserve(now + DAY).unwrap().unwrap();
    assert_eq!((sent.id, sent.body), (retry.id, retry.body));
}

#[test]
fn lines_must_add_up_and_a_full_row_leaves_the_rest_for_later() {
    let broken = Lines {
        total: 1,
        recovered: 1,
        ..LINES
    };
    assert!(with_lines(Some(broken)).validate().is_err());

    let full = with_lines(Some(Lines {
        total: 9_999_999,
        ..LINES
    }));
    let rows = [("a".to_owned(), full.clone()), ("b".to_owned(), full)];
    let contribution = installation::Contribution::placeholder("2027-01-02".into());
    let batch = summary::Batch::build_for(
        Uuid::new_v4(),
        rows.iter().map(|(k, v)| (k, v)),
        Some(&contribution),
        Some(&summary::Details { theme: None }),
    )
    .unwrap();
    assert_eq!(batch.keys, ["a"]);
}

#[test]
fn the_request_goes_to_the_route_of_its_schema() {
    for (schema, path) in [(2, "/v2/usage"), (4, "/v4/usage"), (5, "/v5/usage")] {
        let url = Url::parse("https://example.test/v2/usage").unwrap();
        let body = serde_json::json!({ "schema": schema }).to_string();
        assert_eq!(
            request(&Client::new(), url, body).unwrap().url().path(),
            path
        );
    }
}
