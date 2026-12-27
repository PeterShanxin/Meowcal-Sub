use super::*;

#[tokio::test(start_paused = true)]
async fn a_timeout_is_not_a_completed_miss() {
    let start = tokio::time::Instant::now();
    let mut scan = Pending {
        scan: Box::pin(async {
            tokio::time::sleep(search::LIMIT * 2 + std::time::Duration::from_secs(1)).await;
            Ok(Found {
                model: Some("verified".into()),
                ..Found::default()
            })
        }),
        partial: Default::default(),
        resume: start,
        delay: std::time::Duration::from_secs(5),
    };
    assert!(
        scan.advance().await.is_err(),
        "an unfinished scan must be resumed"
    );
    let first = scan.delay;
    assert!(scan.advance().await.is_err());
    assert!(scan.delay > first);
    assert_eq!(
        scan.advance().await.unwrap().unwrap().model,
        Some("verified".into())
    );
}

fn status() -> core_client::CoreStatus {
    serde_json::from_value(serde_json::json!({
        "installed":true, "ready":true, "model":"test", "version":"1",
        "storageRoot":"C:/cache/sub1/development/0.3.9/x86_64",
        "managedConfig":{"kind":"hy-mt","executablePath":"C:/cache/server.exe","modelPath":"C:/cache/test.gguf","port":10001}
    })).unwrap()
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn completing_a_repair_outside_home_clears_the_missing_view() {
    let state = AppState::default();
    *lock_or_recover(&state.recovery.view) = Some(View::default());
    folder::save_status(
        &state,
        LocalEngineConfig::default(),
        status(),
        false,
        |_| Ok(()),
    )
    .await
    .unwrap();
    assert!(lock_or_recover(&state.recovery.view).is_none());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_engine_preference_edited_during_install_survives_completion() {
    let state = AppState::default();
    let saved = LocalEngineConfig::default();
    lock_or_recover(&state.config)
        .translation
        .local_engine
        .cpu_only = !saved.cpu_only;
    folder::save_status(&state, saved.clone(), status(), false, |_| Ok(()))
        .await
        .unwrap();
    assert_ne!(
        lock_or_recover(&state.config)
            .translation
            .local_engine
            .cpu_only,
        saved.cpu_only
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_new_registration_wins_over_a_stale_repair() {
    let state = AppState::default();
    lock_or_recover(&state.config)
        .translation
        .local_engine
        .managed_runtime = status().managed_config;
    assert!(folder::save_status(
        &state,
        LocalEngineConfig::default(),
        status(),
        false,
        |_| Ok(())
    )
    .await
    .is_err());
}

#[test]
fn a_failed_neighbour_does_not_hide_a_returning_saved_folder() {
    let old = PathBuf::from("saved");
    let mut found = Found::default();
    found.complete.push((Some("neighbour".into()), vec![]));
    assert!(!tried_saved_folder(&found, &old));
    found.complete.push((Some(old.clone()), vec![]));
    assert!(tried_saved_folder(&found, &old));
}

#[tokio::test]
async fn no_quote_until_the_destination_is_known() {
    let view = review(&Found::default()).await.unwrap();
    assert!(view.repair_bytes.is_none());
}

#[tokio::test]
async fn cancelling_repair_does_not_abandon_an_unfinished_search() {
    let recovery = Recovery::default();
    *lock_or_recover(&recovery.view) = Some(View::default());
    let work = Pending {
        scan: Box::pin(std::future::pending()),
        partial: Default::default(),
        resume: tokio::time::Instant::now(),
        delay: std::time::Duration::from_secs(5),
    };
    let (send, mut cancel) = oneshot::channel();
    send.send(()).unwrap();
    let result = scan_slice(&recovery, work, &mut cancel).await;
    assert_eq!(result.err().as_deref(), Some("ENGINE_REPAIR_CANCELLED"));
    assert!(lock_or_recover(&recovery.pending).is_some());
}
