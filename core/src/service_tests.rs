use super::*;

#[tokio::test]
async fn languages_returns_the_catalog_and_rejects_parameters() {
    let root = std::env::temp_dir().join(format!("core-languages-{}", std::process::id()));
    let mut service = Service::default();
    service
        .hello(
            serde_json::from_value(json!({
                "client":"sub1", "profile":"development", "expectedVersion":CORE_VERSION,
                "storageRoot":root
            }))
            .unwrap(),
        )
        .unwrap();
    let request = |params: Value| -> Request {
        serde_json::from_value(
            json!({"id":1,"api":API_VERSION,"method":"languages","params":params}),
        )
        .unwrap()
    };
    let reply = service.handle(request(json!({})), &|_| {}).await.unwrap();
    assert_eq!(reply["languages"].as_array().unwrap().len(), 38);
    let error = service
        .handle(request(json!({"installed":true})), &|_| {})
        .await
        .unwrap_err();
    assert_eq!(error.code, "INVALID_PARAMS");
    assert!(crate::protocol::capabilities().contains(&"languageCatalog"));
    drop(service);
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn unhealthy_status_releases_assets_for_another_consumer() {
    let root = std::env::temp_dir().join(format!("core-stale-lease-{}", std::process::id()));
    let mut service = Service::default();
    service
        .hello(
            serde_json::from_value(json!({
                "client":"sub1", "profile":"development", "expectedVersion":CORE_VERSION,
                "storageRoot":root
            }))
            .unwrap(),
        )
        .unwrap();
    let session = service.session.as_mut().unwrap();
    session.lease = Some(
        Lease::acquire(&session.paths.root, false, Duration::from_secs(1))
            .await
            .unwrap(),
    );
    session.endpoint = Some("http://127.0.0.1:1".into());
    assert_eq!(session.status().await["ready"], false);
    assert!(session.endpoint.is_none());
    let repair = Lease::acquire(&session.paths.root, true, Duration::from_millis(100))
        .await
        .unwrap();
    drop(repair);
    drop(service);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn status_lists_setup_downloads_from_the_shipped_manifest() {
    let root = std::env::temp_dir().join(format!("core-status-downloads-{}", std::process::id()));
    let mut service = Service::default();
    service
        .hello(
            serde_json::from_value(json!({
                "client":"sub1", "profile":"development", "expectedVersion":CORE_VERSION,
                "storageRoot":root
            }))
            .unwrap(),
        )
        .unwrap();
    let session = service.session.as_mut().unwrap();
    let downloads = session.status().await["downloads"].clone();
    let manifest = EngineManifest::shipped().unwrap();
    assert_eq!(downloads["modelBytes"], manifest.model.artifact.size_bytes);
    assert_eq!(downloads["verified"], false);
    let bundled = cfg!(meowcal_bundled_runtime);
    assert_eq!(downloads["runtimeBundled"], bundled);
    let archive = manifest
        .runtime_for_current_arch()
        .unwrap()
        .archive
        .size_bytes;
    assert_eq!(
        downloads["runtimeBytes"],
        if bundled { json!(null) } else { json!(archive) }
    );
    // Only a qualified Snapdragon X1 lists the NPU runtime; CI hosts have none.
    if !cfg!(all(windows, target_arch = "aarch64")) {
        assert_eq!(downloads["accelerationBytes"], json!(null));
    }
    drop(service);
    let _ = std::fs::remove_dir_all(root);
}

#[cfg(feature = "ppocr")]
#[tokio::test]
async fn pack_requests_report_unknown_missing_and_damaged_without_installing() {
    use crate::ocr_packs::{
        lookup,
        tests::{seed, Base},
    };
    let base = Base::new();
    let root = base.partition("sub1", CORE_VERSION);
    let mut service = Service::default();
    let request = |method: &str, params: Value| {
        serde_json::from_value::<Request>(json!({"id":1,"method":method,"api":1,"params":params}))
            .unwrap()
    };
    let progress = |msg: String| assert!(!msg.starts_with("Recognition pack"), "{msg}");
    let hello_params = json!({
        "client": "sub1", "profile": "development",
        "expectedVersion": CORE_VERSION, "storageRoot": base.0
    });
    let hello = service
        .handle(request("hello", hello_params), &progress)
        .await
        .unwrap();
    assert!(hello["capabilities"]
        .as_array()
        .unwrap()
        .contains(&json!("ocrRecognizerPacks")));
    assert!(hello.get("packs").is_none());
    let catalog = service
        .handle(request("languages", json!({})), &progress)
        .await
        .unwrap();
    let packs = catalog["packs"].as_array().unwrap();
    assert_eq!(packs.len(), 8);
    assert!(packs.iter().all(|p| p["installed"] == false));
    let arabic = packs.iter().find(|p| p["id"] == "arabic").unwrap();
    assert_eq!(arabic["tags"], json!(["ar", "fa", "ur", "ug"]));
    assert_eq!(arabic["script"], "Arab");
    for (method, id, code) in [
        ("ocrInitialize", "arabic", "OCR_PACK_NOT_INSTALLED"),
        ("ocrInitialize", "unknown", "OCR_PACK_UNKNOWN"),
        ("ocrRecognizeBgra", "korean", "OCR_PACK_NOT_INSTALLED"),
        ("ocrRecognizeBgra", "../unknown", "OCR_PACK_UNKNOWN"),
        ("ocrInitialize", "th", "OCR_PACK_NOT_INSTALLED"),
    ] {
        let mut req = if method == "ocrRecognizeBgra" {
            let mut frame = request(
                method,
                json!({
                    "engine": "ppOcrV6", "recognizer": id, "width": 1, "height": 1, "stride": 4, "timeoutMs": 3000
                }),
            );
            frame.payload = vec![0; 4];
            frame
        } else {
            request(method, json!({"engine": "ppOcrV6", "recognizer": id}))
        };
        req.payload_bytes = req.payload.len() as u64;
        assert_eq!(service.handle(req, &progress).await.unwrap_err().code, code);
    }
    for (method, params, code) in [
        ("ocrPackInstall", json!({"id":"../bad"}), "OCR_PACK_UNKNOWN"),
        (
            "ocrPackRemove",
            json!({"id":"th","url":"example"}),
            "INVALID_PARAMS",
        ),
        (
            "ocrInitialize",
            json!({"engine":"windows","recognizer":"korean"}),
            "INVALID_PARAMS",
        ),
    ] {
        assert_eq!(
            service
                .handle(request(method, params), &progress)
                .await
                .unwrap_err()
                .code,
            code
        );
    }
    let repair = |allow| {
        request(
            "checkRepair",
            json!({"requireTranslation":false,"allowDownload":allow}),
        )
    };
    assert_eq!(
        service.handle(repair(true), &progress).await.unwrap()["recognitionPacks"],
        json!([])
    );
    assert!(!base.0.exists());
    seed(lookup("korean").unwrap(), &root, b"broken");
    let catalog = service
        .handle(request("languages", json!({})), &progress)
        .await
        .unwrap();
    assert!(catalog["packs"]
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p["installed"] == true && p["id"] == "korean"));
    for allow in [false, true] {
        let result = service.handle(repair(allow), &progress).await.unwrap();
        assert_eq!(
            result["recognitionPacks"],
            json!([{"id":"korean","state":"needsDownload"}])
        );
    }
}
