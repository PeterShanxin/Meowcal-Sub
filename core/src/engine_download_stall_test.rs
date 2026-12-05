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
        "Model",
    )
    .await
    .unwrap();
    server.join().unwrap();
    assert_eq!(
        progress.into_inner().unwrap(),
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
