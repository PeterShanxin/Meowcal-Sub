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
