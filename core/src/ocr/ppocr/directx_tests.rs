use super::adapter::has_room;
use super::*;

#[test]
fn a_disconnected_binding_falls_back_and_cannot_replay_a_map() {
    let (tx, requests) = sync_channel(1);
    let (responses, rx) = sync_channel(1);
    drop((requests, responses));
    let mut detector = Detector {
        lane: Some(Lane {
            tx,
            rx,
            pending: None,
            prepared: vec![(1024, 160)],
        }),
        previous: true,
        ..Default::default()
    };
    let mut reader = PpOcr::new().unwrap();
    reader.limit_threads(Some(4));
    let frame = vec![255; 1024 * 150 * 4];
    let result = detector.read(&reader, &frame, 1024, 150).unwrap();
    assert!(result.lines.is_empty());
    assert!(detector.failed && detector.lane.is_none());
    detector.reset();
    assert!(detector
        .read(&reader, &frame, 1024, 150)
        .unwrap()
        .lines
        .is_empty());
    assert!(detector.failed && detector.lane.is_none());
}

#[test]
fn a_new_size_or_a_smaller_thread_budget_does_not_start_a_binding() {
    let mut reader = PpOcr::new().unwrap();
    reader.limit_threads(Some(4));
    let mut detector = Detector::default();
    for (w, h) in [(1024, 150), (960, 96), (1024, 150)] {
        let frame = vec![0; (w * h * 4) as usize];
        assert!(detector
            .read(&reader, &frame, w, h)
            .unwrap()
            .text
            .is_empty());
        assert!(detector.lane.is_none());
    }
    reader.limit_threads(Some(1));
    assert!(detector.read(&reader, &[], 1024, 150).is_err());
    assert!(!detector.previous && detector.lane.is_none());
}

#[test]
fn memory_floor_requires_both_physical_and_commit_headroom() {
    const GIB: u64 = 1 << 30;
    assert!(!has_room(8 * GIB, 6 * GIB, 6 * GIB));
    assert!(!has_room(16 * GIB, 4 * GIB - 1, 8 * GIB));
    assert!(!has_room(16 * GIB, 8 * GIB, 4 * GIB - 1));
    assert!(has_room(16 * GIB, 4 * GIB, 4 * GIB));
}

#[test]
fn another_worker_can_take_the_slot_only_after_release() {
    let name = HSTRING::from(format!(
        r"Local\MeowcalSub.DirectX.Test.{}",
        std::process::id()
    ));
    let try_worker = || {
        std::thread::scope(|scope| {
            scope
                .spawn(|| Lease::acquire(&name).is_some())
                .join()
                .unwrap()
        })
    };
    let owner = Lease::acquire(&name).unwrap();
    assert!(!try_worker());
    drop(owner);
    assert!(try_worker());
}

#[test]
fn a_new_binding_and_all_concurrent_reads_stay_on_cpu_until_the_ack() {
    let (tx, requests) = sync_channel(1);
    let (responses, rx) = sync_channel(1);
    let mut lane = Lane {
        tx,
        rx,
        pending: None,
        prepared: vec![(960, 128)],
    };
    assert_eq!(lane.poll((960, 128)), Some(true));
    assert_eq!(lane.poll((1152, 160)), Some(false));
    assert!(matches!(
        requests.try_recv(),
        Ok(Request::Prepare((1152, 160)))
    ));
    assert_eq!(lane.poll((960, 128)), Some(false));
    assert!(lane.detect((960, 128), &vec![0.; 3 * 960 * 128]).is_none());
    assert!(requests.try_recv().is_err());
    responses.try_send((Instant::now(), Vec::new())).unwrap();
    assert_eq!(lane.poll((1152, 160)), Some(true));
    assert_eq!(lane.poll((960, 160)), Some(false));
    assert!(matches!(
        requests.try_recv(),
        Ok(Request::Prepare((960, 160)))
    ));
    responses.try_send((Instant::now(), Vec::new())).unwrap();
    assert_eq!(lane.poll((960, 128)), Some(true));
    assert_eq!(lane.poll((960, 160)), Some(true));
    assert_eq!(lane.poll((1024, 160)), None);
    assert!(requests.try_recv().is_err());
}

#[test]
fn unexpected_maps_cannot_acknowledge_a_new_binding() {
    let (tx, _requests) = sync_channel(1);
    let (responses, rx) = sync_channel(1);
    let mut lane = Lane {
        tx,
        rx,
        pending: Some(Instant::now()),
        prepared: vec![(960, 128)],
    };
    responses.try_send((Instant::now(), vec![1.])).unwrap();
    assert_eq!(lane.poll((960, 128)), None);
}

#[test]
fn a_missing_extra_or_shifted_line_rejects_the_new_binding() {
    let line = super::super::TextBox {
        x0: 5,
        x1: 100,
        y0: 10,
        y1: 25,
        confidence: 0.92,
    };
    assert!(same_regions(&[line], &[line]));
    assert!(!same_regions(&[line], &[]));
    assert!(!same_regions(&[line], &[line, line]));
    assert!(!same_regions(
        &[line],
        &[super::super::TextBox { x0: 6, ..line }]
    ));
}

#[test]
fn late_or_missing_preparation_cannot_enable_detection() {
    let (tx, _requests) = sync_channel(1);
    let (responses, rx) = sync_channel(1);
    let mut lane = Lane {
        tx,
        rx,
        pending: Some(Instant::now() - Duration::from_secs(11)),
        prepared: vec![(960, 128)],
    };
    assert_eq!(lane.poll((960, 128)), None);
    responses.try_send((Instant::now(), Vec::new())).unwrap();
    assert_eq!(lane.poll((960, 128)), None);
    let started = lane.pending.unwrap();
    responses
        .try_send((started + Duration::from_secs(1), Vec::new()))
        .unwrap();
    assert_eq!(lane.poll((960, 128)), Some(true));
}
