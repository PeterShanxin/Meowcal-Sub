use super::download::{download_client, download_with_client};
use super::*;
use crate::engine_manifest::EngineManifest;
use sha2::{Digest, Sha256};
use std::io::Write;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::fs;
use zip::write::SimpleFileOptions;

#[tokio::test]
async fn a_real_archive_is_extracted() {
    let root = fixture_path("extract", "dir");
    let archive = root.join("runtime.zip");
    let destination = root.join("destination");
    std::fs::create_dir_all(&root).unwrap();
    write_archive(&archive, "bin/llama-server.exe", b"payload");

    extract_zip(&archive, &destination)
        .await
        .expect("valid archive should extract");

    assert_eq!(
        std::fs::read(destination.join("bin/llama-server.exe")).unwrap(),
        b"payload"
    );
    std::fs::remove_dir_all(root).ok();
}

#[tokio::test]
async fn an_unsafe_archive_path_is_rejected() {
    let root = fixture_path("extract-unsafe", "dir");
    let archive = root.join("runtime.zip");
    let destination = root.join("destination");
    std::fs::create_dir_all(&root).unwrap();
    for name in [
        "../outside.txt",
        "bin/../../outside.txt",
        "/outside.txt",
        "\\outside.txt",
        "C:/outside.txt",
        "C:outside.txt",
        "//server/share/outside.txt",
    ] {
        write_archive(&archive, name, b"payload");

        let error = extract_zip(&archive, &destination).await.expect_err(name);

        assert!(
            error.starts_with("ENGINE_EXTRACT_FAILED:"),
            "{name}: {error}"
        );
        assert!(error.contains("unsafe archive path"), "{name}: {error}");
        assert!(!root.join("outside.txt").exists(), "{name}");
        assert!(!destination.join("outside.txt").exists(), "{name}");
    }
    std::fs::remove_dir_all(root).ok();
}

#[tokio::test]
async fn an_archive_path_with_a_nul_byte_is_rejected() {
    let root = fixture_path("extract-nul", "dir");
    let archive = root.join("runtime.zip");
    let destination = root.join("destination");
    std::fs::create_dir_all(&root).unwrap();
    write_archive(&archive, "badXname", b"payload");
    let mut bytes = std::fs::read(&archive).unwrap();
    for index in (0..bytes.len() - 8).rev() {
        if &bytes[index..index + 8] == b"badXname" {
            bytes[index + 3] = 0;
        }
    }
    std::fs::write(&archive, bytes).unwrap();

    let error = extract_zip(&archive, &destination)
        .await
        .expect_err("NUL path");
    assert!(
        error.contains("unsafe archive path") || error.contains("invalid archive"),
        "{error}"
    );
    assert!(!destination.join("bad").exists());
    std::fs::remove_dir_all(root).ok();
}

#[tokio::test]
async fn duplicate_case_insensitive_archive_paths_are_rejected() {
    let root = fixture_path("extract-duplicate", "dir");
    let archive = root.join("runtime.zip");
    let destination = root.join("destination");
    std::fs::create_dir_all(&root).unwrap();
    let file = std::fs::File::create(&archive).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    writer
        .start_file("bin/Runtime.dll", SimpleFileOptions::default())
        .unwrap();
    writer.write_all(b"first").unwrap();
    writer
        .start_file("BIN/runtime.DLL", SimpleFileOptions::default())
        .unwrap();
    writer.write_all(b"second").unwrap();
    writer.finish().unwrap();

    let error = extract_zip(&archive, &destination)
        .await
        .expect_err("case-insensitive duplicate archive paths must fail");

    assert!(error.contains("duplicate archive path"), "{error}");
    std::fs::remove_dir_all(root).ok();
}

#[tokio::test]
async fn a_failing_extraction_names_the_archive_and_reason() {
    let missing = fixture_path("absent", "zip");
    let destination = std::env::temp_dir();

    let error = extract_zip(&missing, &destination)
        .await
        .expect_err("extracting an absent archive must fail");

    assert!(error.starts_with("ENGINE_EXTRACT_FAILED:"), "{error}");
    assert!(error.contains(&missing.display().to_string()), "{error}");
    assert!(error.contains("could not open archive"), "{error}");
}

#[tokio::test]
async fn a_truncated_or_corrupted_archive_is_rejected() {
    let root = fixture_path("extract-corrupt", "dir");
    let archive = root.join("runtime.zip");
    let destination = root.join("destination");
    std::fs::create_dir_all(&root).unwrap();
    let file = std::fs::File::create(&archive).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    writer
        .start_file(
            "llama-server.exe",
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored),
        )
        .unwrap();
    writer.write_all(b"payload").unwrap();
    writer.finish().unwrap();
    let valid = std::fs::read(&archive).unwrap();

    std::fs::write(&archive, &valid[..valid.len() / 2]).unwrap();
    let error = extract_zip(&archive, &destination)
        .await
        .expect_err("a truncated archive must fail");
    assert!(error.contains("invalid archive"), "{error}");

    let mut corrupted = valid.clone();
    let payload = corrupted
        .windows(7)
        .position(|window| window == b"payload")
        .unwrap();
    corrupted[payload] ^= 0xff;
    std::fs::write(&archive, &corrupted).unwrap();
    let error = extract_zip(&archive, &destination)
        .await
        .expect_err("a checksum mismatch must fail");
    assert!(error.starts_with("ENGINE_EXTRACT_FAILED:"), "{error}");
    assert!(
        error.contains("could not write llama-server.exe"),
        "{error}"
    );
    std::fs::remove_dir_all(root).ok();
}

fn write_archive(path: &Path, name: &str, payload: &[u8]) {
    let file = std::fs::File::create(path).unwrap();
    let mut writer = zip::ZipWriter::new(file);
    writer
        .start_file(name, SimpleFileOptions::default())
        .unwrap();
    writer.write_all(payload).unwrap();
    writer.finish().unwrap();
}

#[tokio::test]
async fn same_sized_corrupt_artifact_is_not_treated_as_installed() {
    let path = fixture_path("integrity", "bin");
    std::fs::write(&path, b"trusted").unwrap();
    let expected_hash = digest_file_hex(&path).unwrap();
    assert!(file_matches(&path, 7, &expected_hash).await.unwrap());
    std::fs::write(&path, b"corrupt").unwrap();
    assert!(!file_matches(&path, 7, &expected_hash).await.unwrap());
    std::fs::remove_file(path).unwrap();
}

#[tokio::test]
async fn corrupt_runtime_executable_requires_repair() {
    let manifest = EngineManifest::shipped().unwrap();
    let runtime = manifest.runtime_for_current_arch().unwrap();
    let path = fixture_path("runtime-corrupt", "exe");
    std::fs::write(&path, vec![0; runtime.executable.size_bytes as usize]).unwrap();
    assert!(!file_matches(
        &path,
        runtime.executable.size_bytes,
        &runtime.executable.sha256
    )
    .await
    .unwrap());
    std::fs::remove_file(path).unwrap();
}

// Synchronous recovery may run on a 1 MiB Windows main-thread stack, so hashing
// must fit comfortably inside a smaller stack.
#[test]
fn blocking_verification_fits_in_a_small_thread_stack() {
    let path = fixture_path("small-stack", "bin");
    std::fs::write(&path, b"trusted").unwrap();
    let expected_hash = crate::sha256::encode_hex(&Sha256::digest(b"trusted").into());

    let verified_path = path.clone();
    let matched = std::thread::Builder::new()
        .stack_size(256 * 1024)
        .spawn(move || file_matches_blocking(&verified_path, 7, &expected_hash))
        .unwrap()
        .join()
        .unwrap();

    std::fs::remove_file(path).unwrap();
    assert!(matched);
}

fn fixture_path(label: &str, extension: &str) -> std::path::PathBuf {
    let unique = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir().join(format!(
        "meowcal-{label}-{}-{unique}.{extension}",
        std::process::id()
    ))
}

fn local_download_server(
    responses: Vec<(&'static str, &'static str, &'static str)>,
) -> (String, std::thread::JoinHandle<()>) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/asset", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        for (requested_range, headers, body) in responses {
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
            let request = String::from_utf8(request).unwrap().to_ascii_lowercase();
            let range = request
                .lines()
                .find_map(|line| line.strip_prefix("range: "));
            assert_eq!(range.unwrap_or(""), requested_range);
            write!(stream, "{headers}\r\nconnection: close\r\n\r\n{body}").unwrap();
        }
    });
    (url, server)
}

#[tokio::test]
async fn interrupted_download_resumes_without_fetching_completed_bytes() {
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
    download_file(&report, &url, &file, Some(8), "Model")
        .await
        .unwrap();
    server.join().unwrap();
    let expected = [
        "Model: 0%",
        "Model: 50%",
        "Model download reconnecting.",
        "Model: 50%",
        "Model: 100%",
    ];
    assert_eq!(progress.into_inner().unwrap(), expected);
    assert_eq!(fs::read(&file).await.unwrap(), b"abcdefgh");
    assert!(!file.with_extension("download.part").exists());
    fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn steady_download_can_take_longer_than_the_idle_timeout() {
    let root = fixture_path("download-slow", "dir");
    fs::create_dir_all(&root).await.unwrap();
    let file = root.join("asset.bin");
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/asset", listener.local_addr().unwrap());
    let server = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(3)))
            .unwrap();
        stream.set_nodelay(true).unwrap();
        let mut request = Vec::new();
        while !request.ends_with(b"\r\n\r\n") {
            let mut byte = [0];
            std::io::Read::read_exact(&mut stream, &mut byte).unwrap();
            request.extend(byte);
        }
        stream
            .write_all(b"HTTP/1.1 200 OK\r\ncontent-length: 6\r\nconnection: close\r\n\r\n")
            .unwrap();
        for (index, byte) in b"abcdef".iter().enumerate() {
            if index > 0 {
                std::thread::sleep(Duration::from_millis(120));
            }
            stream.write_all(&[*byte]).unwrap();
        }
    });
    let client = download_client(Duration::from_secs(2), Duration::from_millis(450)).unwrap();
    download_with_client(&client, &|_| {}, &url, &file, Some(6), "Model")
        .await
        .unwrap();
    server.join().unwrap();
    assert_eq!(fs::read(&file).await.unwrap(), b"abcdef");
    fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn wrong_resume_offset_does_not_modify_the_partial_file() {
    let root = fixture_path("download-offset", "dir");
    fs::create_dir_all(&root).await.unwrap();
    let file = root.join("asset.bin");
    let part = file.with_extension("download.part");
    fs::write(&part, b"abcd").await.unwrap();
    let (url, server) = local_download_server(vec![(
        "bytes=4-",
        "HTTP/1.1 206 Partial Content\r\ncontent-length: 4\r\ncontent-range: bytes 5-8/9",
        "fghi",
    )]);
    let error = download_file(&|_| {}, &url, &file, Some(8), "Model")
        .await
        .unwrap_err();
    server.join().unwrap();
    assert!(error.starts_with("ENGINE_DOWNLOAD_RANGE:"));
    assert_eq!(fs::read(&part).await.unwrap(), b"abcd");
    assert!(!file.exists());
    fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn server_ignoring_range_replaces_rather_than_appends() {
    let root = fixture_path("download-no-range", "dir");
    fs::create_dir_all(&root).await.unwrap();
    let file = root.join("asset.bin");
    fs::write(file.with_extension("download.part"), b"old!")
        .await
        .unwrap();
    let (url, server) = local_download_server(vec![(
        "bytes=4-",
        "HTTP/1.1 200 OK\r\ncontent-length: 8",
        "abcdefgh",
    )]);
    download_file(&|_| {}, &url, &file, Some(8), "Model")
        .await
        .unwrap();
    server.join().unwrap();
    assert_eq!(fs::read(&file).await.unwrap(), b"abcdefgh");
    fs::remove_dir_all(root).await.unwrap();
}

#[tokio::test]
async fn transient_failure_cannot_retry_indefinitely() {
    let root = fixture_path("download-retry-limit", "dir");
    fs::create_dir_all(&root).await.unwrap();
    let file = root.join("asset.bin");
    let (url, server) = local_download_server(vec![
        (
            "",
            "HTTP/1.1 503 Service Unavailable\r\ncontent-length: 0",
            ""
        );
        3
    ]);
    let error = download_file(&|_| {}, &url, &file, Some(8), "Model")
        .await
        .unwrap_err();
    server.join().unwrap();
    assert!(error.starts_with("ENGINE_DOWNLOAD_HTTP:"));
    assert!(!file.exists());
    fs::remove_dir_all(root).await.unwrap();
}

#[path = "engine_download_stall_test.rs"]
mod download_stall;
