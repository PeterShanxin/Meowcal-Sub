use super::*;
use std::sync::Mutex as StdMutex;

// The operation gate is process-wide, so these tests take turns.
static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

type Seen = Arc<StdMutex<Vec<(String, Event)>>>;

fn recorder() -> (Emit, Seen) {
    let seen = Arc::new(StdMutex::new(Vec::new()));
    let sink = seen.clone();
    let emit: Emit = Arc::new(move |id, event| sink.lock().unwrap().push((id.to_owned(), event)));
    (emit, seen)
}

#[tokio::test]
async fn install_reports_progress_and_frees_the_slot_when_it_finishes() {
    let _turn = TURN.lock().await;
    let (emit, seen) = recorder();
    install("korean", emit, |progress| async move {
        assert_eq!(active_id().as_deref(), Some("korean"));
        progress("Recognition pack: 40% (ETA: 9s)".into());
        Ok(())
    })
    .await
    .unwrap();
    assert_eq!(active_id(), None);
    let events: Vec<_> = seen
        .lock()
        .unwrap()
        .iter()
        .map(|(_, e)| e.clone())
        .collect();
    assert_eq!(
        events,
        [
            Event::Started,
            Event::Progress {
                line: "Recognition pack: 40% (ETA: 9s)".into()
            },
            Event::Finished
        ]
    );
}

#[tokio::test]
async fn a_second_operation_is_refused_while_one_runs() {
    let _turn = TURN.lock().await;
    let (emit, _) = recorder();
    let (release, wait) = tokio::sync::oneshot::channel::<()>();
    let first = tokio::spawn(install("korean", emit.clone(), |_| async move {
        let _ = wait.await;
        Ok(())
    }));
    while active_id().is_none() {
        tokio::task::yield_now().await;
    }
    let second = install("th", emit, |_| async { Ok(()) }).await;
    assert_eq!(second, Err(BUSY.to_string()));
    release.send(()).unwrap();
    first.await.unwrap().unwrap();
}

#[tokio::test]
async fn cancel_ends_the_download_and_reports_it_apart_from_a_failure() {
    let _turn = TURN.lock().await;
    let (emit, seen) = recorder();
    let running = tokio::spawn(install("korean", emit, |_| async {
        std::future::pending::<Result<(), String>>().await
    }));
    while active_id().is_none() {
        tokio::task::yield_now().await;
    }
    assert!(cancel());
    assert_eq!(running.await.unwrap(), Err(CANCELLED.to_string()));
    assert_eq!(active_id(), None);
    assert!(!cancel());
    assert_eq!(seen.lock().unwrap().last().unwrap().1, Event::Cancelled);
}

#[tokio::test]
async fn a_failed_download_keeps_its_error_for_the_retry_row() {
    let _turn = TURN.lock().await;
    let (emit, seen) = recorder();
    let error = install("korean", emit.clone(), |_| async {
        Err("CORE_ENGINE_DOWNLOAD_HTTP: 503".to_string())
    })
    .await
    .unwrap_err();
    assert_eq!(
        seen.lock().unwrap().last().unwrap().1,
        Event::Failed { error }
    );
    install("korean", emit, |_| async { Ok(()) }).await.unwrap();
}

#[tokio::test]
async fn removal_retries_after_releasing_the_ocr_worker_when_no_session_runs() {
    let _turn = TURN.lock().await;
    let released = std::cell::Cell::new(false);
    let attempts = std::cell::Cell::new(0);
    let result = remove(
        || Ok::<_, &str>(()),
        || released.set(true),
        || {
            attempts.set(attempts.get() + 1);
            let held = !released.get();
            async move {
                if held {
                    Err("CORE_OCR_PACK_IN_USE: another operation is using the pack".to_string())
                } else {
                    Ok(())
                }
            }
        },
    )
    .await;
    assert_eq!((result, attempts.get()), (Ok(()), 2));
}

#[tokio::test]
async fn removal_does_not_end_a_running_sessions_reader() {
    let _turn = TURN.lock().await;
    let released = std::cell::Cell::new(false);
    let result = remove(
        || Err::<(), _>("TRANSLATION_ACTIVE"),
        || released.set(true),
        || async { Err("CORE_OCR_PACK_IN_USE: in use".to_string()) },
    )
    .await;
    assert_eq!(result, Err("TRANSLATION_ACTIVE".to_string()));
    assert!(!released.get());
}

#[tokio::test]
async fn removal_reports_other_failures_without_retrying() {
    let _turn = TURN.lock().await;
    let attempts = std::cell::Cell::new(0);
    let result = remove(
        || Ok::<_, &str>(()),
        || panic!("the worker is not involved"),
        || {
            attempts.set(attempts.get() + 1);
            async { Err("CORE_OCR_PACK_STORAGE: denied".to_string()) }
        },
    )
    .await;
    assert!(result.unwrap_err().contains("STORAGE"));
    assert_eq!(attempts.get(), 1);
}
