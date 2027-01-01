//! Consent migration and installation-counting regressions.
use super::*;

#[test]
fn legacy_enabled_scope_changes_only_at_notice_and_never_backfills() {
    let files = sandbox();
    let now = SystemTime::now();
    let legacy = serde_json::json!({
        "choice": true, "enabledSince": now, "lastAttempt": null,
        "pending": null, "eligible": {}
    });
    fs::write(
        files.state.join("usage-v2.json"),
        serde_json::to_vec(&legacy).unwrap(),
    )
    .unwrap();
    let before = status(&files, true, false).unwrap();
    assert!(before.enabled && !before.ask && !before.installation_consent);
    save(&files, 1);
    let first: Value =
        serde_json::from_str(&files.preview(SystemTime::now()).unwrap().unwrap()).unwrap();
    assert_eq!(first["schema"], 2);
    assert!(first.get("installation").is_none());
    let notice = status(&files, true, true).unwrap();
    assert!(notice.enabled && notice.ask && !notice.installation_consent);
    assert!(notice_shown(&files).unwrap());
    assert!(!status(&files, true, true).unwrap().ask);
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    save(&files, 2);
    let second: Value =
        serde_json::from_str(&files.preview(SystemTime::now()).unwrap().unwrap()).unwrap();
    assert_eq!(second["schema"], 4);
    assert!(second.get("installation").is_none());
    assert_eq!(second["contribution"]["firstDay"], true);
    assert_ne!(second["summary"], first["summary"]);
}

#[test]
fn legacy_identifier_is_removed_without_changing_choice_and_without_reissuing_old_data() {
    let files = sandbox();
    let now = SystemTime::now();
    let token = Uuid::new_v4();
    let legacy = serde_json::json!({
        "choice": true, "installationConsent": true, "installationNoticeSeen": true,
        "installation": { "month": "2027-01", "id": token },
        "enabledSince": now, "lastAttempt": null,
        "pending": null, "eligible": {}
    });
    fs::write(
        files.state.join("usage-v2.json"),
        serde_json::to_vec(&legacy).unwrap(),
    )
    .unwrap();
    let before = status(&files, true, true).unwrap();
    assert!(before.enabled && before.installation_consent && !before.ask);
    let stored = fs::read_to_string(files.state.join("usage-v2.json")).unwrap();
    assert!(!stored.contains(&token.to_string()));
    assert!(files.preview(SystemTime::now()).unwrap().is_none());

    save(&files, 1);
    let first = files.preview(SystemTime::now()).unwrap().unwrap();
    assert_eq!(first, files.preview(SystemTime::now()).unwrap().unwrap());
    let json: Value = serde_json::from_str(&first).unwrap();
    assert_eq!(json["schema"], 4);
    assert!(json.get("installation").is_none());
    assert_eq!(json["contribution"]["firstDay"], true);
    assert_eq!(json["contribution"]["firstMonth"], true);
    let batch = files.reserve(SystemTime::now()).unwrap().unwrap();
    assert_eq!(first, batch.body);
    files.finish(batch.id).unwrap();
    choose(&files, &watch::channel(()).0, false).unwrap();
    let ledger: Value =
        serde_json::from_slice(&fs::read(files.state.join("usage-v2.json")).unwrap()).unwrap();
    assert!(ledger["periods"]["day"].is_null());
    assert!(ledger["periods"]["month"].is_null());
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
}

#[test]
fn explicit_or_legacy_opt_out_never_becomes_default_on() {
    let files = sandbox();
    let legacy = serde_json::json!({
        "choice": false, "enabledSince": null, "lastAttempt": null,
        "pending": null, "eligible": {}
    });
    fs::write(
        files.state.join("usage-v2.json"),
        serde_json::to_vec(&legacy).unwrap(),
    )
    .unwrap();
    let state = status(&files, true, true).unwrap();
    assert!(!state.enabled && !state.ask && !state.installation_consent);
    assert!(!notice_shown(&files).unwrap());
    save(&files, 1);
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
}

#[test]
fn dismissal_race_cannot_reenable_a_concurrent_off_choice() {
    let files = sandbox();
    assert!(status(&files, true, true).unwrap().ask);
    assert!(!status(&files, true, false).unwrap().enabled);
    choose(&files, &watch::channel(()).0, false).unwrap();
    assert!(!notice_shown(&files).unwrap());
    assert!(!status(&files, true, true).unwrap().ask);
}

#[test]
fn old_recorded_off_is_invited_once_without_enrollment() {
    let files = sandbox();
    let legacy = serde_json::json!({
        "choice": false, "enabledSince": null, "lastAttempt": null,
        "pending": null, "eligible": {}
    });
    fs::write(
        files.state.join("usage-v2.json"),
        serde_json::to_vec(&legacy).unwrap(),
    )
    .unwrap();
    let status_before = status(&files, true, true).unwrap();
    assert!(status_before.reinvite && !status_before.ask && !status_before.enabled);
    assert!(!status(&files, false, true).unwrap().reinvite);
    assert!(!status(&files, true, false).unwrap().reinvite);
    // A mere status read (including another read after restart) cannot consume the notice.
    assert!(status(&files, true, true).unwrap().reinvite);
    assert!(reinvite_shown(&files).unwrap());
    assert!(!reinvite_shown(&files).unwrap());
    assert!(!status(&files, true, true).unwrap().reinvite);
    assert!(!notice_shown(&files).unwrap());
    save(&files, 1);
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    // The optional invitation requires a real explicit choice; nothing is backfilled.
    choose(&files, &watch::channel(()).0, true).unwrap();
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    save(&files, 2);
    assert!(files.preview(SystemTime::now()).unwrap().is_some());
    choose(&files, &watch::channel(()).0, false).unwrap();
    assert!(!status(&files, true, true).unwrap().reinvite);
    assert!(!notice_shown(&files).unwrap());
}

#[test]
fn new_opt_out_before_notice_is_not_reinvited() {
    let files = sandbox();
    let start = status(&files, true, true).unwrap();
    assert!(start.ask && !start.enabled && !start.reinvite);
    assert!(!reinvite_shown(&files).unwrap());
    choose(&files, &watch::channel(()).0, false).unwrap();
    assert!(!status(&files, true, true).unwrap().reinvite);
    assert!(!notice_shown(&files).unwrap());
    assert!(!reinvite_shown(&files).unwrap());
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
