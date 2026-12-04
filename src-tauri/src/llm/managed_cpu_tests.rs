use super::*;

fn managed_cpu_config() -> TranslationConfig {
    let mut config = base_config();
    config.foundry_local.cpu_only = true;
    config.foundry_local.managed_runtime = Some(crate::config::ManagedLocalRuntimeConfig {
        kind: "hy-mt".into(),
        executable_path: String::new(),
        model_path: String::new(),
        port: 11436,
    });
    config
}

#[tokio::test(start_paused = true)]
async fn managed_cpu_accepts_a_slow_first_answer_with_or_without_history() {
    for context in [None, Some("Previous subtitle")] {
        let config = managed_cpu_config();
        let backend = TestBackend {
            id: BackendId::FoundryLocal,
            available: true,
            ready_state: ReadyState::Ready,
            response: Ok("We will take the bus home tomorrow.".into()),
            delay_ms: 2_811,
        };
        let manager =
            TranslationManager::with_backends(config, vec![Box::new(backend)], Arc::default(), 500);
        let result = manager
            .translate_with_context("明天我们坐公共汽车回家。", "zh-CN", "en-US", context)
            .await;
        assert_eq!(result.backend_used, BackendId::FoundryLocal, "{result:?}");
        assert_eq!(result.translated, "We will take the bus home tomorrow.");
    }
}

#[tokio::test]
async fn expired_cpu_request_leaves_the_next_answer_for_the_next_cue() {
    use crate::llm::translation_attempt::test_fixtures::{ScriptedBackend, ScriptedStep};
    use crate::pipeline_deadline::{await_within_deadline, SlotOutcome, TRANSLATION_DEADLINE};

    let backend = ScriptedBackend::new(
        BackendId::FoundryLocal,
        vec![ScriptedStep::Hang, ScriptedStep::Ok("Good morning.".into())],
    );
    let calls = Arc::clone(&backend.calls);
    let manager = TranslationManager::with_backends(
        managed_cpu_config(),
        vec![Box::new(backend)],
        Arc::default(),
        500,
    );
    let (_stop, mut stop_rx) = tokio::sync::watch::channel(false);
    let expired = await_within_deadline(
        manager.translate_with_fallback("这句话很长。", "zh-CN", "en-US"),
        TRANSLATION_DEADLINE,
        &mut stop_rx,
    )
    .await;
    let SlotOutcome::Finished(expired) = expired else {
        panic!("manager missed cue deadline")
    };
    assert_eq!(expired.display_state, TranslationDisplayState::EngineSlow);
    assert!(expired
        .warnings
        .iter()
        .any(|w| w == "local_engine: timeout"));
    assert_eq!(calls.load(Ordering::SeqCst), 1);
    let next = manager
        .translate_with_fallback("早上好。", "zh-CN", "en-US")
        .await;
    assert_eq!(next.display_state, TranslationDisplayState::Translated);
    assert_eq!(next.translated, "Good morning.");
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}
