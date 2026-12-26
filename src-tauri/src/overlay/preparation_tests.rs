use super::*;
use crate::config::CaptureRegion;
use crate::session_lifecycle::SessionLifecycle;
use crate::startup_gate::StartupGate;
use std::cell::RefCell;
use std::future::ready;
use tokio::sync::oneshot;

fn selection() -> CaptureSelection {
    CaptureSelection {
        region: CaptureRegion::new(4, 5, 80, 40),
        monitor: CaptureMonitor {
            device_id: "external".into(),
            bounds: CaptureRegion::new(-800, 0, 800, 600),
            scale_factor: 1.25,
        },
    }
}
#[derive(Default)]
struct Overlay {
    events: RefCell<Vec<String>>,
    reject_events: bool,
}

impl PreparationOverlay for Overlay {
    fn announce_start(&self, session: &StartedSession) -> Result<(), String> {
        self.events
            .borrow_mut()
            .push(format!("start {}", session.session_id));
        if self.reject_events {
            Err("event delivery failed".into())
        } else {
            Ok(())
        }
    }

    fn announce_failure(&self, id: &str, message: &str) -> bool {
        self.events
            .borrow_mut()
            .push(format!("failure {id}: {message}"));
        !self.reject_events
    }

    fn hide_overlay(&self) {
        self.events.borrow_mut().push("hide".into());
    }
}

impl Overlay {
    async fn prepare(
        &self,
        lifecycle: &SessionLifecycle,
        id: &str,
        gate: impl Future<Output = Result<(), String>>,
    ) -> Result<(), StartError> {
        prepare(
            &lifecycle.control,
            id,
            ready(Ok(false)),
            gate,
            async {
                self.events.borrow_mut().push(format!("show {id}"));
                Ok((selection(), DeviceWarmup::failed()))
            },
            || self.hide_overlay(),
        )
        .await
    }
    async fn fold(&self) -> Result<(), String> {
        self.events.borrow_mut().push("fold".into());
        Ok(())
    }
}

fn session(session_id: u64, request_id: Option<&str>) -> ActiveSession {
    ActiveSession::new(
        session_id,
        request_id.map(str::to_owned),
        crate::config::AppConfig {
            source_language: "ja-JP".into(),
            ..Default::default()
        },
        crate::ocr::ReaderStatus::fixture(),
    )
}

#[test]
fn a_gate_waiter_resuming_last_cannot_replace_the_newer_request() {
    let mut pending = Preparation::Idle;
    pending.reserve("A");
    pending.reserve("B");
    assert_eq!(pending.opening("A"), Err(cancelled()));
    assert_eq!(pending.opening("B"), Ok(()));
}

#[tokio::test(start_paused = true)]
async fn two_prepares_resume_in_reverse_and_only_the_newer_one_shows() {
    let lifecycle = SessionLifecycle::default();
    let overlay = Overlay::default();
    let (release_a, gate_a) = oneshot::channel();
    let (a, ()) = tokio::join!(biased;
        overlay.prepare(&lifecycle, "A", async { gate_a.await.unwrap(); Ok(()) }),
        async {
            tokio::time::timeout(Duration::from_secs(1), overlay.prepare(&lifecycle, "B", ready(Ok(()))))
                .await.expect("the older gate waiter must release control").unwrap();
            release_a.send(()).unwrap();
        }
    );
    assert_eq!(a, Err(cancelled()));
    let pending = lifecycle.control.lock().await;
    assert_eq!(pending.selected("B"), Ok(&selection()));
    assert!(matches!(
        &*pending,
        Preparation::Warming {
            device: Some(_),
            ..
        }
    ));
    assert_eq!(*overlay.events.borrow(), ["show B"]);
}

#[tokio::test(start_paused = true)]
async fn stop_during_gate_prevents_the_overlay_from_opening() {
    let lifecycle = SessionLifecycle::default();
    let overlay = Overlay::default();
    let (release, gate) = oneshot::channel();
    let (opening, ()) = tokio::join!(biased;
        overlay.prepare(&lifecycle, "A", async { gate.await.unwrap(); Ok(()) }),
        async {
            drop(tokio::time::timeout(Duration::from_secs(1), lifecycle.lock_for_stop())
                .await.expect("Stop must acquire control while the gate is closed"));
            release.send(()).unwrap();
        }
    );
    assert_eq!(opening, Err(cancelled()));
    assert!(overlay.events.borrow().is_empty());
}

#[tokio::test]
async fn stop_during_warming_retires_the_prepared_start() {
    let lifecycle = SessionLifecycle::default();
    let overlay = Overlay::default();
    overlay
        .prepare(&lifecycle, "A", ready(Ok(())))
        .await
        .unwrap();
    drop(lifecycle.lock_for_stop().await);
    let mut pending = lifecycle
        .lock_for_start(Some("A"), &StartupGate::default())
        .await
        .unwrap();
    assert_eq!(
        pending.consume("A", Some(selection()), |_| Ok(()), &overlay),
        Err(cancelled())
    );
    assert!(!pending.publish_failure(&overlay, "A", "late error"));
    assert_eq!(*overlay.events.borrow(), ["show A"]);
}

#[tokio::test]
async fn cancel_then_start_folds_once_and_returns_the_typed_code() {
    let lifecycle = SessionLifecycle::default();
    let overlay = Overlay::default();
    overlay
        .prepare(&lifecycle, "A", ready(Ok(())))
        .await
        .unwrap();
    {
        let mut pending = lifecycle.control.lock().await;
        assert!(!pending.cancel("stale", overlay.fold()).await.unwrap());
        assert!(pending.cancel("A", overlay.fold()).await.unwrap());
    }
    let mut pending = lifecycle
        .lock_for_start(Some("A"), &StartupGate::default())
        .await
        .unwrap();
    let error = pending
        .consume("A", Some(selection()), |_| Ok(()), &overlay)
        .unwrap_err();
    assert_eq!(
        serde_json::to_value(error).unwrap(),
        json!({"code":"PREPARATION_CANCELLED"})
    );
    assert!(!pending.publish_failure(&overlay, "A", "late model error"));
    assert_eq!(*overlay.events.borrow(), ["show A", "fold"]);
}

#[tokio::test]
async fn start_then_cancel_keeps_the_announced_session() {
    let lifecycle = SessionLifecycle::default();
    let overlay = Overlay::default();
    let clock = PipelineClock::default();
    overlay
        .prepare(&lifecycle, "B", ready(Ok(())))
        .await
        .unwrap();
    let id = clock.begin_session();
    {
        let mut pending = lifecycle
            .lock_for_start(Some("B"), &StartupGate::default())
            .await
            .unwrap();
        assert_eq!(
            pending.consume("B", Some(selection()), |_| Ok(()), &overlay),
            Ok(selection())
        );
        pending
            .started(&overlay, &clock, session(id, Some("B")))
            .unwrap();
    }
    let mut pending = lifecycle.control.lock().await;
    assert!(!pending.cancel("B", overlay.fold()).await.unwrap());
    assert_eq!(
        pending.face(None).unwrap(),
        (
            "overlay-session-started",
            json!({"sessionId":id,"requestId":"B","sourceLanguage":"ja-JP","targetLanguage":"zh-CN","ocrEngine":"ppOcrV6",
                "recognition":{"profile":"automatic","choiceOrigin":"unknown","reader":"embedded","reason":null}})
        )
    );
    assert_eq!(
        *overlay.events.borrow(),
        ["show B".to_owned(), format!("start {id}")]
    );
}

#[tokio::test]
async fn changed_selection_publishes_the_error_and_hides_if_undeliverable() {
    let message = TargetError::ExpiredSelection.to_string();
    for reject_events in [false, true] {
        let lifecycle = SessionLifecycle::default();
        let overlay = Overlay {
            reject_events,
            ..Overlay::default()
        };
        overlay
            .prepare(&lifecycle, "A", ready(Ok(())))
            .await
            .unwrap();
        let mut pending = lifecycle.control.lock().await;
        let mut moved = selection();
        moved.region.x += 1;
        assert_eq!(
            pending.consume("A", Some(moved), |_| Ok(()), &overlay),
            Err(StartError::Message(message.clone()))
        );
        let mut expected = vec!["show A".into(), format!("failure A: {message}")];
        if reject_events {
            expected.push("hide".into());
            assert!(pending.face(None).is_none());
        } else {
            assert_eq!(
                pending.face(None).unwrap(),
                (
                    "overlay-preparation-failed",
                    json!({"requestId":"A","message":message})
                )
            );
        }
        assert_eq!(*overlay.events.borrow(), expected);
    }
}

#[tokio::test]
async fn failed_start_announcement_invalidates_the_clock_and_hides_native_overlay() {
    let lifecycle = SessionLifecycle::default();
    let overlay = Overlay {
        reject_events: true,
        ..Overlay::default()
    };
    let clock = PipelineClock::default();
    let id = clock.begin_session();
    let mut pending = lifecycle.control.lock().await;
    assert_eq!(
        pending.started(&overlay, &clock, session(id, None)),
        Err(StartError::Message("event delivery failed".into()))
    );
    assert!(!clock.is_session_current(id));
    assert_eq!(
        *overlay.events.borrow(),
        [format!("start {id}"), "hide".into()]
    );
    assert!(pending.face(None).is_none());
}

#[tokio::test]
async fn failure_to_announce_preparing_hides_the_shown_overlay() {
    let control = Mutex::default();
    let overlay = Overlay::default();
    let result = prepare(
        &control,
        "A",
        ready(Ok(false)),
        ready(Ok(())),
        async {
            overlay.events.borrow_mut().push("show A".into());
            Err("could not announce preparation".into())
        },
        || overlay.hide_overlay(),
    )
    .await;
    assert_eq!(
        result,
        Err(StartError::Message("could not announce preparation".into()))
    );
    assert_eq!(*overlay.events.borrow(), ["show A", "hide"]);
    assert_eq!(control.lock().await.opening("A"), Err(cancelled()));
}

#[tokio::test]
async fn home_reload_folds_only_an_unfinished_preparation() {
    let lifecycle = SessionLifecycle::default();
    let overlay = Overlay::default();
    let mut pending = lifecycle.control.lock().await;
    pending.home_reloaded(overlay.fold()).await;
    pending.reserve("A");
    assert!(!pending.cancel("A", overlay.fold()).await.unwrap());
    pending.home_reloaded(overlay.fold()).await;
    assert_eq!(pending.opening("A"), Err(cancelled()));
    drop(pending);
    overlay
        .prepare(&lifecycle, "B", ready(Ok(())))
        .await
        .unwrap();
    let mut pending = lifecycle.control.lock().await;
    pending.home_reloaded(overlay.fold()).await;
    assert_eq!(pending.selected("B"), Err(cancelled()));
    drop(pending);
    overlay
        .prepare(&lifecycle, "C", ready(Ok(())))
        .await
        .unwrap();
    let mut pending = lifecycle.control.lock().await;
    pending.publish_failure(&overlay, "C", "model error");
    pending.home_reloaded(overlay.fold()).await;
    assert_eq!(pending.face(None).unwrap().0, "overlay-preparation-failed");
    let clock = PipelineClock::default();
    let id = clock.begin_session();
    pending
        .started(&overlay, &clock, session(id, None))
        .unwrap();
    pending.home_reloaded(overlay.fold()).await;
    assert_eq!(pending.face(None).unwrap().0, "overlay-session-started");
    assert_eq!(
        *overlay.events.borrow(),
        [
            "fold".into(),
            "show B".into(),
            "fold".into(),
            "show C".into(),
            "failure C: model error".into(),
            format!("start {id}")
        ]
    );
}

#[tokio::test]
async fn a_direct_start_releases_control_to_stop_while_settings_load() {
    let lifecycle = SessionLifecycle::default();
    let gate = StartupGate::default();
    let (start, ()) = tokio::join!(biased; lifecycle.lock_for_start(None, &gate), async {
        assert!(lifecycle.control.try_lock().is_ok(), "direct start held control at the gate");
        gate.mark_ready();
    });
    assert!(start.is_ok());
}

#[test]
fn reload_replays_engine_failure_without_a_new_cue() {
    use crate::core_client::RecoveryStatus;
    let running = Preparation::Running(session(9, None));
    for (state, expected) in [
        (RecoveryStatus::EngineRecovering, "engine_recovering"),
        (
            RecoveryStatus::EngineRecoveryFailed,
            "engine_recovery_failed",
        ),
    ] {
        let (event, payload) = running.face(Some(state)).unwrap();
        assert_eq!(event, "overlay-session-started");
        assert_eq!(payload["sessionId"], 9);
        assert_eq!(payload["recovery"], expected);
    }
    for state in [None, Some(RecoveryStatus::Ready)] {
        assert!(running.face(state).unwrap().1.get("recovery").is_none());
    }
}
