use super::fixtures::*;
use super::*;

#[tokio::test(start_paused = true)]
async fn a_stop_before_work_skips_without_draining() {
    let manager = manager(test_config());
    let summarizer = Arc::new(FakeSummarizer::with_responses(vec![ok("Genre: drama")]));
    let h = harness(manager.clone(), summarizer.clone(), 0);

    fill(&manager, 5, FILLER);
    h.scheduler.schedule_if_needed(0, h.rx.clone());
    let _ = h.tx.send(true);
    advance(1_000).await;
    settle().await;

    assert_eq!(summarizer.calls(), 0);
    let (used, _budget) = manager.context_usage();
    assert_eq!(used, FIVE_LINES_TOKENS);
}

#[tokio::test(start_paused = true)]
async fn a_stop_during_the_retry_keeps_the_history_drained() {
    let manager = manager(test_config());
    let summarizer = Arc::new(FakeSummarizer::with_responses(vec![
        failed(),
        failed(),
        failed(),
    ]));
    let h = harness(manager.clone(), summarizer.clone(), 0);

    fill(&manager, 5, FILLER);
    h.scheduler.schedule_if_needed(0, h.rx.clone());
    advance(901).await;
    settle().await;
    assert_eq!(summarizer.calls(), 1);

    let _ = h.tx.send(true);
    advance(501).await;
    settle().await;

    assert_eq!(summarizer.calls(), 1, "stop interrupts the retry");
    let (used, _budget) = manager.context_usage();
    assert_eq!(used, DRAINED_TOKENS, "no restore on stop, as before");
}

#[tokio::test(start_paused = true)]
async fn switching_pairs_releases_an_in_flight_context_summary() {
    struct PendingSummary;
    #[async_trait]
    impl ContextSummarizer for PendingSummary {
        async fn summarize(&self, _history: &[String]) -> Result<String, SummarizerError> {
            std::future::pending().await
        }
    }
    let h = harness(manager(test_config()), Arc::new(PendingSummary), 0);
    fill(&h.manager, 5, FILLER);
    h.scheduler.schedule_if_needed(0, h.rx.clone());
    advance(901).await;
    settle().await;
    assert!(h.scheduler.in_flight.load(Ordering::SeqCst));
    h.tx.send(true).unwrap();
    settle().await;
    assert!(!h.scheduler.in_flight.load(Ordering::SeqCst));
}
