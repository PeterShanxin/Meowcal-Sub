use super::*;

fn model_artifact(url: String, fallback_url: String) -> DownloadArtifact {
    DownloadArtifact {
        file_name: "model.gguf".into(),
        url,
        fallback_url: Some(fallback_url),
        size_bytes: 8,
        sha256: crate::sha256::encode_hex(&Sha256::digest(b"abcdefgh").into()),
        license_id: "test".into(),
    }
}

#[tokio::test]
async fn model_fallback_starts_without_primary_partial_bytes() {
    let root = fixture_path("model-fallback", "dir");
    fs::create_dir_all(&root).await.unwrap();
    let file = root.join("model.gguf");
    let part = file.with_extension("download.part");
    fs::write(&part, b"abcd").await.unwrap();
    let (primary, first) = local_download_server(vec![(
        "bytes=4-",
        "HTTP/1.1 503 Service Unavailable\r\ncontent-length: 0",
        "",
    )]);
    let (backup, second) = local_download_server(vec![(
        "",
        "HTTP/1.1 200 OK\r\ncontent-length: 8",
        "abcdefgh",
    )]);
    let events = std::sync::Mutex::new(Vec::new());
    download_verified_model(
        &|event| events.lock().unwrap().push(event),
        &model_artifact(primary, backup),
        &file,
    )
    .await
    .unwrap();
    first.join().unwrap();
    second.join().unwrap();
    assert_eq!(fs::read(&file).await.unwrap(), b"abcdefgh");
    assert!(!part.exists());
    assert!(events
        .into_inner()
        .unwrap()
        .contains(&"Model download trying another source.".into()));
    fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn bad_downloads_do_not_overwrite_an_existing_candidate() {
    let root = fixture_path("model-fallback-badhash", "dir");
    fs::create_dir_all(&root).await.unwrap();
    let file = root.join("model.gguf");
    fs::write(&file, b"existing").await.unwrap();
    let response = ("", "HTTP/1.1 200 OK\r\ncontent-length: 8", "badbytes");
    let (primary, first) = local_download_server(vec![response]);
    let (backup, second) = local_download_server(vec![response]);
    let error = download_verified_model(&|_| {}, &model_artifact(primary, backup), &file)
        .await
        .unwrap_err();
    first.join().unwrap();
    second.join().unwrap();
    assert!(error.starts_with("ENGINE_MODEL_INTEGRITY_MISMATCH:"));
    assert_eq!(fs::read(&file).await.unwrap(), b"existing");
    fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn verified_primary_model_does_not_contact_the_backup() {
    let root = fixture_path("model-primary", "dir");
    fs::create_dir_all(&root).await.unwrap();
    let file = root.join("model.gguf");
    let (primary, first) = local_download_server(vec![(
        "",
        "HTTP/1.1 200 OK\r\ncontent-length: 8",
        "abcdefgh",
    )]);
    download_verified_model(
        &|event| assert_ne!(event, "Model download trying another source."),
        &model_artifact(primary, "http://127.0.0.1:1/unused".into()),
        &file,
    )
    .await
    .unwrap();
    first.join().unwrap();
    assert_eq!(fs::read(&file).await.unwrap(), b"abcdefgh");
    fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn cancellation_during_the_backup_leaves_the_previous_candidate() {
    let root = fixture_path("model-cancel", "dir");
    fs::create_dir_all(&root).await.unwrap();
    let file = root.join("model.gguf");
    fs::write(&file, b"existing").await.unwrap();
    let (primary, first) = local_download_server(vec![(
        "",
        "HTTP/1.1 503 Service Unavailable\r\ncontent-length: 0",
        "",
    )]);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let backup = format!("http://{}/asset", listener.local_addr().unwrap());
    let artifact = model_artifact(primary, backup);
    let download = download_verified_model(&|_| {}, &artifact, &file);
    tokio::pin!(download);
    tokio::select! {
        result = &mut download => panic!("completed before the backup was ready: {result:?}"),
        socket = listener.accept() => {
            let (_stream, _) = socket.unwrap();
        }
        _ = tokio::time::sleep(Duration::from_secs(3)) => panic!("backup was not tried"),
    }
    first.join().unwrap();
    assert_eq!(fs::read(&file).await.unwrap(), b"existing");
    fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn interrupted_primary_gets_one_same_source_resume_before_switching() {
    let root = fixture_path("model-primary-resume", "dir");
    fs::create_dir_all(&root).await.unwrap();
    let file = root.join("model.gguf");
    let (primary, first) = local_download_server(vec![
        ("", "HTTP/1.1 200 OK\r\ncontent-length: 8", "abcd"),
        (
            "bytes=4-",
            "HTTP/1.1 206 Partial Content\r\ncontent-length: 4\r\ncontent-range: bytes 4-7/8",
            "efgh",
        ),
    ]);
    download_verified_model(
        &|event| assert_ne!(event, "Model download trying another source."),
        &model_artifact(primary, "http://127.0.0.1:1/unused".into()),
        &file,
    )
    .await
    .unwrap();
    first.join().unwrap();
    assert_eq!(fs::read(&file).await.unwrap(), b"abcdefgh");
    fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn failed_mirror_names_the_host_and_artifact_without_exposing_the_url() {
    let root = fixture_path("model-mirror-details", "dir");
    fs::create_dir_all(&root).await.unwrap();
    let missing = ("", "HTTP/1.1 404 Not Found\r\ncontent-length: 0", "");
    let (primary, first) = local_download_server(vec![missing]);
    let (backup, second) = local_download_server(vec![missing]);
    let artifact = model_artifact(primary, format!("{backup}?signature=private"));
    let error = download_verified_model(&|_| {}, &artifact, &root.join("model.gguf"))
        .await
        .unwrap_err();
    first.join().unwrap();
    second.join().unwrap();
    fs::remove_dir_all(root).await.unwrap();
    assert!(
        error.starts_with("ENGINE_DOWNLOAD_HTTP: Model from 127.0.0.1: 404"),
        "{error}"
    );
    assert!(!error.contains("private") && !error.contains("/asset"));
}
