use super::*;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires reviewed Core and a private installed MEOWCAL_CORE_TEST_STORAGE; waits five minutes"]
async fn real_core_stopped_session_releases_only_translation() {
    let storage = PathBuf::from(
        std::env::var_os("MEOWCAL_CORE_TEST_STORAGE").expect("installed test storage"),
    );
    register_headless(Some(storage), Vec::new()).expect("register Core");
    let _shutdown = scopeguard::guard((), |_| shutdown_owned());
    idle::capture_started();
    let ready = super::ready(READY_TIMEOUT, None).await.expect("warm Core");
    assert!(ready.ready);
    let translation = owned_pid().expect("translation process");
    preconnect_ocr();
    let prepared = live_ocr_pid().expect("prepared reader");
    preconnect_ocr();
    ocr_languages_blocking().expect("independent OCR process");
    let ocr_pid = || {
        OCR.get()
            .and_then(|slot| slot.lock().ok()?.as_ref().map(Transport::pid))
    };
    let ocr = ocr_pid().expect("OCR process");
    assert_eq!(prepared, ocr);
    assert_ne!(translation, ocr);
    let check_answer = |response: Value| {
        let text = response
            .pointer("/choices/0/message/content")
            .and_then(Value::as_str)
            .expect("translated text")
            .to_ascii_lowercase();
        assert!(text.contains("clock") && text.contains("tower"), "{text}");
    };
    idle::capture_stopped();
    tokio::time::sleep(Duration::from_secs(5)).await;
    idle::capture_started();
    let warm = Instant::now();
    check_answer(
        complete(completion_request(&ready.model), 90_000)
            .await
            .expect("warm translation"),
    );
    assert_eq!(owned_pid(), Some(translation));
    println!(
        "Warm first correct answer {:?}, translation PID {translation}, OCR PID {ocr}",
        warm.elapsed()
    );

    idle::capture_stopped();
    let stopped = tokio::time::Instant::now();
    for seconds in [30, 60, 90, 120, 150, 180, 210, 240, 270, 295] {
        tokio::time::sleep_until(stopped + Duration::from_secs(seconds)).await;
        assert!(
            matches!(status_if_idle().await.unwrap(), StatusPoll::Status(status) if status.ready)
        );
        assert_eq!(owned_pid(), Some(translation));
    }
    tokio::time::timeout_at(stopped + Duration::from_secs(320), async {
        while owned_pid().is_some() {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    })
    .await
    .expect("idle interval releases the owned translation process");
    assert!(stopped.elapsed() >= Duration::from_secs(300));
    assert!(!cached_status().expect("retained install metadata").ready);
    assert_eq!(ocr_pid(), Some(ocr));
    println!("Translation process released after {:?}", stopped.elapsed());
    let status = status().await.expect("cold status");
    assert!(status.installed && !status.ready);
    idle::capture_started();
    let cold = Instant::now();
    let restarted = super::ready(READY_TIMEOUT, None)
        .await
        .expect("cold startup");
    assert!(restarted.ready);
    check_answer(
        complete(completion_request(&ready.model), 90_000)
            .await
            .expect("cold translation"),
    );
    assert_eq!(ocr_pid(), Some(ocr));
    println!(
        "Cold first correct answer {:?}, acceleration {:?}",
        cold.elapsed(),
        restarted.acceleration
    );
}
