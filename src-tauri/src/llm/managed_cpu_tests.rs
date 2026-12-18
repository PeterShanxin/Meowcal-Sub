use super::*;

fn managed_cpu_config() -> TranslationConfig {
    let mut config = base_config();
    config.local_engine.cpu_only = true;
    config.local_engine.managed_runtime = Some(crate::config::ManagedLocalRuntimeConfig {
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
            id: BackendId::LocalEngine,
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
        assert_eq!(result.backend_used, BackendId::LocalEngine, "{result:?}");
        assert_eq!(result.translated, "We will take the bus home tomorrow.");
    }
}

// Issue #605: a CPU line that needs longer than five seconds used to be
// abandoned and shown as untranslated. It now finishes and is shown.
#[tokio::test(start_paused = true)]
async fn managed_cpu_finishes_a_line_that_takes_longer_than_five_seconds() {
    use crate::pipeline_deadline::{await_within_deadline, engine_deadline, SlotOutcome};

    let config = managed_cpu_config();
    let deadline = engine_deadline(&config.local_engine);
    let backend = TestBackend {
        id: BackendId::LocalEngine,
        available: true,
        ready_state: ReadyState::Ready,
        response: Ok("We will take the bus home tomorrow.".into()),
        delay_ms: 7_000,
    };
    let manager =
        TranslationManager::with_backends(config, vec![Box::new(backend)], Arc::default(), 500);
    let (_stop, mut stop_rx) = tokio::sync::watch::channel(false);
    let outcome = await_within_deadline(
        manager.translate_with_fallback("明天我们坐公共汽车回家。", "zh-CN", "en-US"),
        deadline,
        &mut stop_rx,
    )
    .await;

    let SlotOutcome::Finished(result) = outcome else {
        panic!("a seven-second CPU line missed its deadline")
    };
    assert_eq!(result.display_state, TranslationDisplayState::Translated);
    assert_eq!(result.translated, "We will take the bus home tomorrow.");
}

// Real time: the attempt budget runs on std::time::Instant, which paused
// tokio time does not move, so a paused clock would let the hung attempt retry.
#[tokio::test]
async fn expired_cpu_request_leaves_the_next_answer_for_the_next_cue() {
    use crate::llm::translation_attempt::test_fixtures::{ScriptedBackend, ScriptedStep};
    use crate::pipeline_deadline::{await_within_deadline, engine_deadline, SlotOutcome};

    let backend = ScriptedBackend::new(
        BackendId::LocalEngine,
        vec![ScriptedStep::Hang, ScriptedStep::Ok("Good morning.".into())],
    );
    let calls = Arc::clone(&backend.calls);
    let mut config = managed_cpu_config();
    config.local_engine.timeout_ms = 5_000;
    let deadline = engine_deadline(&config.local_engine);
    let manager =
        TranslationManager::with_backends(config, vec![Box::new(backend)], Arc::default(), 500);
    let (_stop, mut stop_rx) = tokio::sync::watch::channel(false);
    let expired = await_within_deadline(
        manager.translate_with_fallback("这句话很长。", "zh-CN", "en-US"),
        deadline,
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

#[tokio::test]
#[ignore = "requires a release build and an isolated installed CPU engine"]
async fn native_cpu_timeout_recovery() {
    use crate::pipeline_deadline::{await_within_deadline, engine_deadline, SlotOutcome};

    let root =
        std::env::var_os("MEOWCAL_CPU_TEST_STORE").expect("set an isolated Core storage root");
    crate::core_client::register_headless(Some(root.into()), vec![]).unwrap();
    let _shutdown = scopeguard::guard((), |_| {
        let _ = crate::core_client::owned_pid();
        crate::core_client::shutdown_owned();
    });
    let _ = tracing_subscriber::fmt()
        .with_env_filter("meowcal_sub::core_client::transport::diagnostics=info")
        .with_ansi(false)
        .try_init();
    crate::core_client::select_cpu_only(true).unwrap();
    let ready = crate::core_client::ready(Duration::from_secs(90), None)
        .await
        .unwrap();
    assert!(ready.ready && ready.acceleration.as_deref() == Some("cpu"));
    let pid = crate::core_client::owned_pid().unwrap();
    let mut config = base_config();
    config.allow_mock_fallback = false;
    config.local_engine.managed_runtime = Some(ready.managed_config.unwrap());
    config.local_engine.model = Some(ready.model);
    // Keep the old five-second line deadline so long cues still time out for real.
    config.local_engine.timeout_ms = 5_000;
    let deadline = engine_deadline(&config.local_engine);
    let backend = LocalEngineBackend::new(config.local_engine.clone());
    let manager =
        TranslationManager::with_backends(config, vec![Box::new(backend)], Arc::default(), 2500);
    let run_cue = |text: String| {
        let manager = &manager;
        async move {
            let (_stop, mut receiver) = tokio::sync::watch::channel(false);
            let start = Instant::now();
            let outcome = await_within_deadline(
                manager.translate_with_fallback(&text, "zh-CN", "en-US"),
                deadline,
                &mut receiver,
            )
            .await;
            (outcome, start.elapsed())
        }
    };

    let (control, control_time) =
        run_cue("如果明天早上的火车还是不能准时到站，我们就得带着两个孩子坐汽车回家了。".into())
            .await;
    println!("35-character control: {control_time:?} {control:?}");
    assert!(
        matches!(control, SlotOutcome::Finished(r) if r.backend_used == BackendId::LocalEngine
        && r.display_state == TranslationDisplayState::Translated && r.translated.to_lowercase().contains("train"))
    );
    let long = [
        "广播刚刚通知，明天早上六点十二分开往北站的列车改停第三站台，七点二十五分开往南站的列车改停第五站台，八点三十六分开往东站的列车改停第七站台，九点四十七分开往西站的列车改停第二站台，请带小孩的旅客提前十分钟到服务台领取纸质车票。",
        "请把明天的行程逐项记下来，早上七点半先到北站接两位老师，八点十五分带他们去市图书馆。中午去河边取回蓝色文件夹和三张车票，下午两点到邮局把四封信分别寄给住在南街、北街、东街和西街的四位同学，最后把收据和两本旧地图送回旅馆。",
    ];
    let short = [
        ("谢谢你。", "thank"),
        ("早上好。", "morning"),
        ("明天见。", "tomorrow"),
    ];
    let mut timeouts = 0;
    let mut recovered = 0;
    for i in 0..24 {
        let (stress, stress_time) =
            run_cue(format!("第{}组。{}", i + 1, long[i % long.len()])).await;
        let (source, expected) = short[i % short.len()];
        let (next, next_time) = run_cue(source.into()).await;
        let expired = matches!(&stress, SlotOutcome::Finished(r) if r.warnings.iter().any(|w| w == "local_engine: timeout"));
        let valid = matches!(&next, SlotOutcome::Finished(r) if r.backend_used == BackendId::LocalEngine
            && r.display_state == TranslationDisplayState::Translated && r.translated.to_lowercase().contains(expected));
        println!(
            "pair={} engine={} stress_ms={} timeout={} next_ms={} short_ok={} next={next:?}",
            i + 1,
            pid,
            stress_time.as_millis(),
            expired,
            next_time.as_millis(),
            valid
        );
        assert!(
            matches!(stress, SlotOutcome::Finished(_)),
            "long cue exhausted the pipeline deadline"
        );
        if expired {
            timeouts += 1;
            recovered += usize::from(valid);
        }
        if timeouts == 8 {
            break;
        }
    }
    assert_eq!(crate::core_client::owned_pid(), Some(pid));
    assert!(timeouts >= 8, "only {timeouts} genuine timeouts exercised");
    assert_eq!(
        recovered, timeouts,
        "first short translations after real CPU timeouts"
    );
}
