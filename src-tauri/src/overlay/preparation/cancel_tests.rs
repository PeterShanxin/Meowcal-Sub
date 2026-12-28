use super::*;

async fn cancel_request(
    lifecycle: &SessionLifecycle,
    overlay: &Overlay,
    id: &str,
) -> Result<bool, String> {
    lifecycle
        .lock_for_cancel(id)
        .await
        .cancel(id, overlay.fold())
        .await
}

async fn open_reader<'a>(
    lifecycle: &'a SessionLifecycle,
    id: Option<&str>,
    open: impl Future<Output = ()>,
) -> Result<tokio::sync::MutexGuard<'a, Preparation>, StartError> {
    let stop = lifecycle.stop_requests();
    let gate = StartupGate::default();
    gate.mark_ready();
    let pending = lifecycle.lock_for_start(id, &gate).await?;
    lifecycle.wait_for_start(id, stop, open).await?;
    Ok(pending)
}

#[tokio::test]
async fn cancel_before_queued_start_skips_reader() {
    let lifecycle = SessionLifecycle::default();
    let overlay = Overlay::default();
    overlay
        .prepare(&lifecycle, "A", ready(Ok(())))
        .await
        .unwrap();
    assert!(cancel_request(&lifecycle, &overlay, "A").await.unwrap());
    let mut polled = false;
    let result = open_reader(&lifecycle, Some("A"), async { polled = true }).await;
    assert!(!polled, "the cancelled start opened its reader");
    assert_eq!(result.err(), Some(cancelled()));
}

#[tokio::test]
async fn cancel_during_reader_open_prevents_announcement() {
    let lifecycle = SessionLifecycle::default();
    let overlay = Overlay::default();
    let clock = PipelineClock::default();
    overlay
        .prepare(&lifecycle, "A", ready(Ok(())))
        .await
        .unwrap();
    let (release, reader) = oneshot::channel();
    let start = async {
        let mut pending =
            open_reader(&lifecycle, Some("A"), async { reader.await.unwrap() }).await?;
        pending.consume("A", Some(selection()), |_| Ok(()), &overlay)?;
        pending.started(&overlay, &clock, session(clock.begin_session(), Some("A")))
    };
    let cancel = cancel_request(&lifecycle, &overlay, "A");
    // Poll Start until it waits for the reader, then Cancel, then finish opening.
    let (started, folded, ()) = tokio::join!(biased; start, cancel, async {
        let _ = release.send(());
    });
    assert_eq!(*overlay.events.borrow(), ["show A", "fold"]);
    assert_eq!(started, Err(cancelled()));
    assert_eq!(folded, Ok(true));

    overlay
        .prepare(&lifecycle, "B", ready(Ok(())))
        .await
        .unwrap();
    let mut next = open_reader(&lifecycle, Some("B"), ready(())).await.unwrap();
    next.consume("B", Some(selection()), |_| Ok(()), &overlay)
        .unwrap();
    next.started(&overlay, &clock, session(clock.begin_session(), Some("B")))
        .unwrap();
    assert_eq!(
        *overlay.events.borrow(),
        ["show A", "fold", "show B", "start 1"]
    );
}

#[tokio::test]
async fn stale_cancel_cannot_interrupt_a_replacement_or_direct_start() {
    let lifecycle = SessionLifecycle::default();
    let overlay = Overlay::default();
    for id in [Some("new"), None] {
        if let Some(id) = id {
            overlay
                .prepare(&lifecycle, id, ready(Ok(())))
                .await
                .unwrap();
        } else {
            drop(lifecycle.lock_for_stop().await);
        }
        let start = async {
            open_reader(&lifecycle, id, tokio::task::yield_now())
                .await
                .map(drop)
        };
        let (opened, cancel) =
            tokio::join!(biased; start, cancel_request(&lifecycle, &overlay, "old"));
        assert_eq!(opened, Ok(()));
        assert_eq!(cancel, Ok(false));
    }
}
