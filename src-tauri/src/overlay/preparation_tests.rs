use super::*;
use crate::config::CaptureRegion;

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
fn warming(id: &str) -> Preparation {
    Preparation::Warming {
        id: id.into(),
        selected: selection(),
        since: Instant::now(),
    }
}

#[test]
fn cancel_then_start_returns_the_typed_code_even_if_home_missed_the_event() {
    let mut pending = warming("old");
    assert!(pending.cancel("old"));
    let error = pending.consume("old", selection()).unwrap_err();
    assert_eq!(
        serde_json::to_value(error).unwrap(),
        json!({"code":"PREPARATION_CANCELLED"})
    );
    assert!(!pending.fail("old", "late model error"));
    assert!(pending.face().is_none());
}

#[test]
fn start_then_cancel_leaves_the_committed_start_alone() {
    let mut pending = warming("new");
    assert!(!pending.cancel("old"));
    assert!(!pending.fail("old", "late"));
    assert_eq!(pending.consume("new", selection()), Ok(selection()));
    assert!(!pending.cancel("new"));
    assert_eq!(pending.consume("new", selection()), Err(cancelled()));
}

#[test]
fn changed_selection_keeps_the_existing_actionable_error() {
    let mut pending = warming("one");
    let mut moved = selection();
    moved.region.x += 1;
    let message = TargetError::ExpiredSelection.to_string();
    assert_eq!(
        pending.consume("one", moved),
        Err(StartError::Message(message.clone()))
    );
    assert!(pending.fail("one", &message));
    assert_eq!(
        pending.face().unwrap(),
        (
            "overlay-preparation-failed",
            json!({"requestId":"one","message":message})
        )
    );
    assert!(!pending.cancel("one"));
    assert_eq!(pending.consume("one", selection()), Err(cancelled()));
}

#[test]
fn stop_retires_both_warming_and_gate_waiters() {
    let mut pending = warming("old");
    pending.clear();
    assert_eq!(pending.consume("old", selection()), Err(cancelled()));
    pending.reserve("waiting");
    pending.clear();
    assert_eq!(pending.opening("waiting"), Err(cancelled()));
}

#[test]
fn a_gate_waiter_resuming_last_cannot_replace_the_newer_request() {
    let mut pending = Preparation::Idle;
    pending.reserve("first");
    pending.clear();
    pending.reserve("second");
    assert_eq!(pending.opening("second"), Ok(()));
    assert_eq!(pending.opening("first"), Err(cancelled()));
    assert!(!pending.cancel("first"));
    assert!(pending.cancel("second"));
    assert!(pending.face().is_none());
}

#[test]
fn failure_to_announce_a_direct_start_retires_the_clock_and_overlay() {
    let clock = PipelineClock::default();
    let mut pending = Preparation::Idle;
    let id = clock.begin_session();
    let session = StartedSession {
        session_id: id,
        request_id: None,
        source_language: "ja-JP".into(),
        target_language: "zh-CN".into(),
    };
    let error = "event delivery failed".to_owned();
    assert_eq!(
        pending.finish_announcement(&clock, session, Err(error.clone())),
        Err(StartError::Message(error))
    );
    assert!(!clock.is_session_current(id));
    assert!(pending.face().is_none());
}

#[test]
fn a_fresh_page_can_restore_the_active_session_without_home() {
    let clock = PipelineClock::default();
    let id = clock.begin_session();
    let session = StartedSession {
        session_id: id,
        request_id: Some("one".into()),
        source_language: "ja-JP".into(),
        target_language: "zh-CN".into(),
    };
    let expected =
        json!({"sessionId":id,"requestId":"one","sourceLanguage":"ja-JP","targetLanguage":"zh-CN"});
    let mut pending = Preparation::Idle;
    pending
        .finish_announcement(&clock, session, Ok(()))
        .unwrap();
    assert_eq!(
        pending.face().unwrap(),
        ("overlay-session-started", expected)
    );
}
