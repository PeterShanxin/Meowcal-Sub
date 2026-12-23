use super::*;

#[test]
fn directx_opt_in_requires_sub1_and_respects_cpu_recovery() {
    for (client, force_cpu, env, allowed) in [
        ("sub1", false, None, false),
        ("sub1", false, Some("0"), false),
        ("sub1", false, Some("true"), false),
        ("sub2", false, Some("1"), false),
        ("sub1", true, Some("1"), false),
        ("sub1", false, Some("1"), true),
    ] {
        let mut service = OcrService::default();
        let caps = service.select_detector(client, force_cpu, env.map(std::ffi::OsStr::new));
        assert_eq!(caps.contains(&crate::protocol::FOUR_AREA_DETECTOR), allowed);
        let mut worker = service.worker.lock().unwrap();
        assert_eq!(worker.directx.is_some(), allowed);
        worker.clear();
        assert!(worker.directx.is_none());
    }
}

#[test]
fn four_area_routing_requires_explicit_evidence_on_each_frame() {
    use serde_json::json;
    let legacy = json!({"engine":"ppOcrV6", "maxThreads":4, "width":1024,
                        "height":150, "stride":4096, "timeoutMs":1000});
    let eligible = |v| serde_json::from_value::<Frame>(v).unwrap().allows_directx();
    let mut active = legacy.clone();
    active["fourAreaLayout"] = json!(true);
    assert!(eligible(active.clone()));
    assert!(!eligible(legacy));
    for (field, value) in [
        ("fourAreaLayout", json!(false)),
        ("maxThreads", json!(2)),
        ("maxThreads", json!(null)),
        ("width", json!(1023)),
        ("height", json!(151)),
        ("recognizer", json!("korean")),
        ("engine", json!("windows")),
    ] {
        let mut frame = active.clone();
        frame[field] = value;
        assert!(!eligible(frame), "{field}");
    }
    active["fourAreaLayout"] = json!("true");
    assert!(validate_frame(active.as_object().unwrap(), 4096 * 150).is_err());
}
