use super::*;

#[test]
fn stable_profile_needs_a_specific_release_and_qa_cannot_override_the_exclusion() {
    let version = env!("CARGO_PKG_VERSION");
    for (profile, channel) in [
        (AppProfile::Production, "direct"),
        (AppProfile::Portable, "portable"),
        (AppProfile::Store, "store"),
    ] {
        assert!(authorized_build(profile, version, channel));
        for other in ["", "candidate", "dev", "test", "internal"] {
            assert!(!authorized_build(profile, version, other));
        }
        for other in ["", "0.0.0-rc.1", "1.1.1-beta", "0.0.0+qa"] {
            assert!(!authorized_build(profile, other, channel));
        }
    }
    assert!(!authorized_build(AppProfile::Store, version, "direct"));
    assert!(!authorized_build(
        AppProfile::Development,
        version,
        "direct"
    ));
    assert!(!authorized_build(
        AppProfile::StoreDevelopment,
        version,
        "store"
    ));
    for marker in [
        "MEOWCAL_USAGE_DISABLED",
        "MEOWCAL_QA",
        "MEOWCAL_AUTOMATION",
        "CI",
        "MEOWCAL_EVAL_TRACE",
        "MEOWCAL_EVAL_READER",
        "MEOWCAL_EVAL_CONFIG",
        "MEOWCAL_LOG_DIR",
        "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    ] {
        assert!(isolated_run(|name| name == marker));
    }
    assert!(!isolated_run(|_| false));
}

#[test]
fn a_disabled_launch_cannot_read_or_consume_a_real_users_choice() {
    let files = sandbox();
    assert!(!status(&files, false, Some(Surface::Home)).unwrap().ask);
    assert_eq!(fs::read_dir(&files.state).unwrap().count(), 0);
    let (cancel, _) = watch::channel(());
    choose(&files, &cancel, true).unwrap();
    assert!(!status(&files, false, Some(Surface::Home)).unwrap().enabled);
    assert!(status(&files, true, None).unwrap().enabled);
    fs::write(files.state.join("usage-v2.json"), b"invalid").unwrap();
    assert!(!status(&files, false, Some(Surface::Home)).unwrap().enabled);
}

#[test]
fn opting_in_never_backfills_old_sessions_or_internal_qa_records() {
    let files = sandbox();
    let (cancel, _) = watch::channel(());
    let old = save(&files, 1);
    choose(&files, &cancel, true).unwrap();
    // This one started before the choice, but its final write arrived later.
    files
        .enroll(Some(&old), &record(), SystemTime::UNIX_EPOCH)
        .unwrap();
    // QA and development processes can save feedback but never enroll.
    let qa = store::file_in(&files.logs, "prod", 2);
    store::persist(&qa, &record()).unwrap();
    completed(Some(&qa), &record(), SystemTime::now());
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    save(&files, 3);
    let preview = files.preview(SystemTime::now()).unwrap().unwrap();
    let data: Value = serde_json::from_str(&preview).unwrap();
    assert_eq!(
        data["sessions"][0]["latency"],
        serde_json::json!([0, 1, 0, 0, 0, 0, 0])
    );
    assert_eq!(data["sessions"][0]["errorCounts"]["TRANSLATION_TIMEOUT"], 1);
    choose(&files, &cancel, false).unwrap();
    choose(&files, &cancel, true).unwrap();
    assert!(files.preview(SystemTime::now()).unwrap().is_none());
    assert!(old.exists() && qa.exists());
}

#[test]
fn thresholds_keep_multi_code_summaries_inside_receiver_limits() {
    let mut record = record();
    for code in [
        "OCR_FAILED",
        "CAPTURE_FAILED",
        "TRANSLATION_FAILED",
        "TRANSLATION_TIMEOUT",
        "DISPLAY_CHANGED",
        "OVERLAY_SEND_FAILED",
    ] {
        record.error_counts.insert(code.into(), u32::MAX);
    }
    let key = "test".to_owned();
    let batch =
        summary::Batch::build(Uuid::new_v4(), std::iter::repeat_n((&key, &record), 10001)).unwrap();
    let data: Value = serde_json::from_str(&batch.body).unwrap();
    assert_eq!(batch.keys.len(), 10000);
    assert_eq!(data["sessions"][0]["errorCounts"]["OCR_FAILED"], 10000);
    assert!(batch.body.len() <= 65_536);
}

#[tokio::test]
async fn a_second_instance_can_revoke_a_reservation_even_after_opt_back_in() {
    let files = sandbox();
    let (sender, _) = watch::channel(());
    let (other, _) = watch::channel(());
    choose(&files, &sender, true).unwrap();
    let record = save(&files, 1);
    let batch = files.reserve(SystemTime::now()).unwrap().unwrap();
    choose(&files, &other, false).unwrap();
    choose(&files, &other, true).unwrap();
    send_reserved(files.clone(), sender.subscribe(), batch, |_| async {
        panic!("the other instance invalidated this reservation")
    })
    .await
    .unwrap();
    assert!(record.exists());
}

#[tokio::test]
async fn opt_out_waits_for_the_other_instances_in_flight_request_to_be_dropped() {
    let files = sandbox();
    let (sender, _) = watch::channel(());
    let (other, _) = watch::channel(());
    choose(&files, &sender, true).unwrap();
    let record = save(&files, 1);
    let (began, started) = tokio::sync::oneshot::channel();
    let (held, mut dropped) = tokio::sync::oneshot::channel::<()>();
    let task = tokio::spawn(deliver(
        files.clone(),
        sender.subscribe(),
        SystemTime::now(),
        |_| async move {
            let _held = held;
            began.send(()).unwrap();
            std::future::pending::<Outcome>().await
        },
    ));
    started.await.unwrap();
    let profile = files.clone();
    tokio::time::timeout(
        Duration::from_secs(5),
        blocking(move || choose(&profile, &other, false)),
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(
        dropped.try_recv(),
        Err(tokio::sync::oneshot::error::TryRecvError::Closed)
    );
    task.await.unwrap().unwrap();
    assert!(record.exists());
    assert!(!status(&files, true, None).unwrap().enabled);
    assert!(files.reserve(SystemTime::now() + DAY).unwrap().is_none());
}
