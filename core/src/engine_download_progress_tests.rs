use super::*;

#[tokio::test]
async fn a_paused_model_stream_reports_waiting_then_returns_to_progress() {
    let root = fixture_path("download-stall", "dir");
    fs::create_dir_all(&root).await.unwrap();
    let file = root.join("asset.bin");
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/model", listener.local_addr().unwrap());
    let (waiting_tx, waiting_rx) = std::sync::mpsc::channel();
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        let mut request = Vec::new();
        while !request.ends_with(b"\r\n\r\n") {
            let mut byte = [0];
            std::io::Read::read_exact(&mut stream, &mut byte).unwrap();
            request.extend(byte);
        }
        stream
            .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 8\r\nconnection: close\r\n\r\nabcd")
            .unwrap();
        waiting_rx.recv_timeout(Duration::from_secs(10)).unwrap();
        stream.write_all(b"efgh").unwrap();
    });
    let progress = std::sync::Mutex::new(Vec::new());
    download_file(
        &|line| {
            if line == "Model download waiting for data." {
                waiting_tx.send(()).unwrap();
            }
            progress.lock().unwrap().push(line);
        },
        &url,
        &file,
        Some(8),
        ArtifactKind::Model,
    )
    .await
    .unwrap();
    server.join().unwrap();
    assert_eq!(
        progress
            .into_inner()
            .unwrap()
            .into_iter()
            .filter(|line| !crate::protocol::has_install_transfer(line))
            .collect::<Vec<_>>(),
        [
            "Model: 0%",
            "Model: 50%",
            "Model download waiting for data.",
            "Model: 100%",
        ]
    );
    assert_eq!(fs::read(&file).await.unwrap(), b"abcdefgh");
    fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn interrupted_download_resumes_without_fetching_completed_bytes() {
    for (kind, expected) in [
        (
            ArtifactKind::Runtime,
            &["Runtime: 50%", "Runtime: 100%"][..],
        ),
        (
            ArtifactKind::Model,
            &[
                "Model: 0%",
                "Model: 50%",
                "Model download reconnecting.",
                "Model: 50%",
                "Model: 100%",
            ][..],
        ),
        (
            ArtifactKind::Acceleration { part: 1, total: 2 },
            &[
                "Acceleration 1/2: 0%",
                "Acceleration 1/2: 50%",
                "Acceleration download reconnecting.",
                "Acceleration 1/2: 50%",
                "Acceleration 1/2: 100%",
            ][..],
        ),
    ] {
        let root = fixture_path("download-resume", "dir");
        fs::create_dir_all(&root).await.unwrap();
        let file = root.join("asset.bin");
        let (url, server) = local_download_server(vec![
            ("", "HTTP/1.1 200 OK\r\ncontent-length: 8", "abcd"),
            (
                "bytes=4-",
                "HTTP/1.1 206 Partial Content\r\ncontent-length: 4\r\ncontent-range: bytes 4-7/8",
                "efgh",
            ),
        ]);
        let progress = std::sync::Mutex::new(Vec::new());
        let report = |line| progress.lock().unwrap().push(line);
        download_file(&report, &url, &file, Some(8), kind)
            .await
            .unwrap();
        server.join().unwrap();
        let progress = progress.into_inner().unwrap();
        if !matches!(kind, ArtifactKind::Acceleration { .. }) {
            assert!(progress
                .iter()
                .any(|line| crate::protocol::has_install_transfer(line)));
        }
        assert_eq!(
            progress
                .into_iter()
                .filter(|line| !crate::protocol::has_install_transfer(line))
                .collect::<Vec<_>>(),
            expected
        );
        assert_eq!(fs::read(&file).await.unwrap(), b"abcdefgh");
        assert!(!file.with_extension("download.part").exists());
        fs::remove_dir_all(root).await.unwrap();
    }
}
