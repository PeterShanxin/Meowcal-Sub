use super::*;

#[test]
fn directx_negotiation_respects_cpu_recovery_and_opt_out() {
    for (client, force_cpu, env, allowed) in [
        ("sub1", false, None, true),
        ("sub1", true, None, false),
        ("sub2", false, None, false),
        ("sub1", false, Some("0"), false),
        ("sub1", false, Some("true"), false),
        ("sub2", false, Some("1"), false),
        ("sub1", true, Some("1"), false),
        ("sub1", false, Some("1"), true),
    ] {
        let mut service = OcrService::default();
        let caps = service.select_detector(client, force_cpu, env.map(std::ffi::OsStr::new));
        assert!(!caps.contains(&"ocrLayoutDirectX"));
        assert_eq!(caps.contains(&crate::protocol::DIRECTX_DETECTOR), allowed);
        let mut worker = service.worker.lock().unwrap();
        assert_eq!(worker.directx.is_some(), allowed);
        worker.clear();
        assert!(worker.directx.is_none());
    }
}

#[test]
fn directx_routing_requires_explicit_evidence_on_each_frame() {
    use serde_json::json;
    let legacy = json!({"engine":"ppOcrV6", "maxThreads":4, "width":1024,
                        "height":150, "stride":4096, "timeoutMs":1000});
    let eligible = |v| serde_json::from_value::<Frame>(v).unwrap().allows_directx();
    let mut active = legacy.clone();
    active["directxLayout"] = json!(true);
    assert!(eligible(active.clone()));
    assert!(!eligible(legacy.clone()));
    let mut shared_cpu = active.clone();
    shared_cpu["maxThreads"] = json!(2);
    assert!(eligible(shared_cpu));
    for (width, height, allowed) in [
        (960, 120, true),
        (960, 160, true),
        (1152, 150, true),
        (959, 120, false),
        (960, 159, false),
        (1152, 151, false),
    ] {
        let mut pair = legacy.clone();
        pair["width"] = json!(width);
        pair["stride"] = json!(width * 4);
        pair["height"] = json!(height);
        assert!(!eligible(pair.clone()));
        pair["directxLayout"] = json!(true);
        assert_eq!(eligible(pair), allowed);
    }
    for (field, value) in [
        ("directxLayout", json!(false)),
        ("timeoutMs", json!(249)),
        ("maxThreads", json!(1)),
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
    active["directxLayout"] = json!("true");
    assert!(validate_frame(active.as_object().unwrap(), 4096 * 150).is_err());
}
