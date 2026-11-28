use super::*;
#[test]
fn late_image_updates_pins_without_readmitting_evicted_frame() {
    let mut history = History::default();
    let token = PipelineToken {
        session_id: 3,
        capture_id: 1,
    };
    let frame = history.frame(token).unwrap().clone();
    history.fault = Some(frame.clone());
    history.completed = Some(frame);
    history.attach_image(token, b"first");
    let live = history.frames.front().unwrap().image.as_ref().unwrap();
    assert!(Arc::ptr_eq(
        live,
        history.fault.as_ref().unwrap().image.as_ref().unwrap()
    ));
    for capture_id in 2..=20 {
        history
            .frame(PipelineToken {
                capture_id,
                ..token
            })
            .unwrap();
    }
    history.attach_image(token, b"late");
    assert_eq!(history.frames.len(), 16);
    assert!(history
        .frames
        .iter()
        .all(|frame| frame.token != token && frame.image.is_none()));
    let fault = history.fault.as_ref().unwrap().image.as_ref().unwrap();
    let completed = history.completed.as_ref().unwrap().image.as_ref().unwrap();
    assert_eq!(fault.as_ref(), b"late");
    assert!(Arc::ptr_eq(fault, completed));
    history
        .frame(PipelineToken {
            session_id: 4,
            ..token
        })
        .unwrap();
    history.attach_image(token, b"stale");
    assert_eq!(history.frames.len(), 1);
    assert!(history.frames.front().unwrap().image.is_none());
}

#[test]
fn frames_never_mix_across_sessions_and_errors_are_pinned() {
    let mut history = History::default();
    let a = PipelineToken {
        session_id: 3,
        capture_id: 10,
    };
    let frame = history.frame(a).unwrap();
    frame.observe(Stage {
        stage: "ocr",
        status: "failed",
        elapsed_ms: Some(33),
        code: Some("OCR_FAILED"),
    });
    history.fault = Some(frame.clone());
    for capture_id in 11..60 {
        history
            .frame(PipelineToken {
                session_id: 3,
                capture_id,
            })
            .unwrap();
    }
    assert_eq!(history.select(Some("OCR_FAILED")).unwrap().token, a);
    assert!(history.select(Some("CAPTURE_FAILED")).is_none());
    history
        .frame(PipelineToken {
            session_id: 4,
            capture_id: 1,
        })
        .unwrap();
    assert!(history.frame(a).is_none());
    assert!(history.select(Some("OCR_FAILED")).is_none());
}
