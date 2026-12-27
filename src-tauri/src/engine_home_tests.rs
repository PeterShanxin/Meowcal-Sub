use super::*;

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
    state.recovery.searching(None);
    let save = || {
        folder::save_status(
            &state,
            LocalEngineConfig::default(),
            status(),
            false,
            |_| Ok(()),
        )
    };
    lock_or_recover(&state.config).source_language = "ja".into();
    save().await.unwrap();
    assert_eq!(lock_or_recover(&state.config).source_language, "ja");
    assert!(!state.recovery.active());
    assert_eq!(save().await.unwrap_err(), "ENGINE_FOLDER_CHANGED");
}

#[test]
fn an_error_stops_search_and_requires_retry() {
    let recovery = Recovery::default();
    recovery.searching(None);
    recovery.fail("ENGINE_FOLDER_SAVE");
    let state = serde_json::to_value(&*lock_or_recover(&recovery.view)).unwrap();
    assert_eq!(state["recoveryError"], "ENGINE_FOLDER_SAVE");
}

#[tokio::test]
async fn adoption_waits_for_a_language_edit() {
    let state = AppState::default();
    let edit = state.session_lifecycle.control.lock().await;
    let (result, ()) = tokio::join!(reserve(&state), async {
        tokio::task::yield_now().await;
        drop(edit);
    });
    assert!(result.is_ok());
}

#[test]
fn equal_prices_do_not_approve_a_different_destination() {
    let old = Quote {
        missing_drive: None,
        repair_bytes: 12,
        repair_downloads: serde_json::json!({"runtimeBytes":12}),
        roots: (Some("old".into()), vec![]),
        drives: 0,
        seen: vec![],
    };
    let mut new = old.clone();
    new.roots.0 = Some("new".into());
    assert!(!repair::same_plan(&old, &new));
}

#[tokio::test]
async fn cancel_precedes_source_verification_and_pricing() {
    let state = AppState::default();
    let (send, mut cancel) = watch::channel(());
    send.send(()).unwrap();
    let result = price(
        &mut Found::default(),
        &state,
        &EngineManifest::shipped().unwrap(),
        &mut cancel,
        0,
    )
    .await;
    assert_eq!(result.err().as_deref(), Some("ENGINE_REPAIR_CANCELLED"));
}
