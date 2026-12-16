//! Cloud detection that ends after the lines that started it.

use super::*;

#[tokio::test(start_paused = true)]
async fn late_cloud_names_are_rendered_without_a_new_line() {
    struct LateSource;

    #[async_trait]
    impl NameSource for LateSource {
        async fn detect(&self, _: &DetectionBatch) -> Result<Vec<(String, NameKind)>, CloudError> {
            tokio::time::sleep(Duration::from_millis(3_000)).await;
            Ok(vec![("青铜剑".into(), NameKind::Thing)])
        }
    }

    let manager = manager(true);
    let renderer = FakeRenderer::new(Rendered::Text("My name is Bronze Sword.".into()));
    let worker = NameWorker::new(
        Arc::clone(&manager),
        Arc::clone(&renderer) as Arc<dyn NameRenderer>,
        Some(Arc::new(LateSource) as Arc<dyn NameSource>),
        "zh-Hans".into(),
        "en".into(),
    );
    let (_stop, stop_rx) = watch::channel(false);

    for line in PLAIN_LINES {
        feed(&manager, &worker, line, &stop_rx);
    }
    // The render task finds nothing to do and ends before the answer comes.
    settle(RENDER_QUIET_MS + 100).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 0);

    settle(3_000 + RENDER_QUIET_MS).await;
    assert_eq!(renderer.calls.load(Ordering::SeqCst), 1);
    assert!(manager.next_name_render().is_none());
}

#[tokio::test(start_paused = true)]
async fn lines_that_wait_during_a_request_go_out_after_it() {
    struct SlowSource(AtomicUsize);

    #[async_trait]
    impl NameSource for SlowSource {
        async fn detect(&self, _: &DetectionBatch) -> Result<Vec<(String, NameKind)>, CloudError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            tokio::time::sleep(Duration::from_millis(3_000)).await;
            Ok(Vec::new())
        }
    }

    let manager = manager(true);
    let cloud = Arc::new(SlowSource(AtomicUsize::new(0)));
    let worker = NameWorker::new(
        Arc::clone(&manager),
        FakeRenderer::new(Rendered::NotReady) as Arc<dyn NameRenderer>,
        Some(Arc::clone(&cloud) as Arc<dyn NameSource>),
        "zh-Hans".into(),
        "en".into(),
    );
    let (_stop, stop_rx) = watch::channel(false);

    for line in PLAIN_LINES {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(10).await;
    for line in ["第二批一", "第二批二", "第二批三", "第二批四"] {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(10).await;
    assert_eq!(cloud.0.load(Ordering::SeqCst), 1);

    // No new line arrives, yet the waiting batch goes once the first ends.
    settle(3_100).await;
    assert_eq!(cloud.0.load(Ordering::SeqCst), 2);
}

#[tokio::test(start_paused = true)]
async fn lines_stop_going_out_once_the_gate_closes() {
    struct CountingSource(AtomicUsize);

    #[async_trait]
    impl NameSource for CountingSource {
        async fn detect(&self, _: &DetectionBatch) -> Result<Vec<(String, NameKind)>, CloudError> {
            self.0.fetch_add(1, Ordering::SeqCst);
            Ok(Vec::new())
        }
    }

    let manager = manager(true);
    let cloud = Arc::new(CountingSource(AtomicUsize::new(0)));
    let open = Arc::new(AtomicBool::new(true));
    let gate_open = Arc::clone(&open);
    let worker = NameWorker::new(
        Arc::clone(&manager),
        FakeRenderer::new(Rendered::NotReady) as Arc<dyn NameRenderer>,
        Some(Arc::clone(&cloud) as Arc<dyn NameSource>),
        "zh-Hans".into(),
        "en".into(),
    )
    .with_cloud_gate(Arc::new(move || gate_open.load(Ordering::SeqCst)));
    let (_stop, stop_rx) = watch::channel(false);

    for line in PLAIN_LINES {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(10).await;
    assert_eq!(cloud.0.load(Ordering::SeqCst), 1);

    open.store(false, Ordering::SeqCst);
    for line in ["第二批一", "第二批二", "第二批三", "第二批四"] {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(100).await;
    assert_eq!(cloud.0.load(Ordering::SeqCst), 1);

    // Lines seen while it was off stay home when it comes back on, so the
    // next batch fills only from new lines.
    open.store(true, Ordering::SeqCst);
    for line in ["第三批一", "第三批二", "第三批三"] {
        feed(&manager, &worker, line, &stop_rx);
    }
    settle(100).await;
    assert_eq!(cloud.0.load(Ordering::SeqCst), 1);
    feed(&manager, &worker, "第三批四", &stop_rx);
    settle(100).await;
    assert_eq!(cloud.0.load(Ordering::SeqCst), 2);
}
