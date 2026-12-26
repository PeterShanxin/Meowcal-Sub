use super::*;
use std::io::{Read, Write};
use std::sync::Arc;

const NEW: &[u8] = b"the new program";
const LICENSE: &[u8] = b"license";

fn hash(bytes: &[u8]) -> String {
    let digest = meowcal_core::sha256::digest_reader(&mut &bytes[..]).unwrap();
    meowcal_core::sha256::encode_hex(&digest)
}

fn metadata() -> String {
    serde_json::json!({
        "schemaVersion": 1,
        "coreVersion": env!("MEOWCAL_EXPECTED_CORE_VERSION"),
        "apiVersion": meowcal_core::protocol::API_VERSION,
        "os": "windows",
        "architecture": if cfg!(target_arch = "aarch64") { "arm64" } else { "x64" },
        "executable": PROGRAM,
        "executableSha256": hash(NEW),
        "license": "LICENSE",
        "licenseSha256": hash(LICENSE),
    })
    .to_string()
}

fn archive() -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    for (name, bytes) in [
        (PROGRAM, NEW),
        ("meowcal-core.json", metadata().as_bytes()),
        ("LICENSE", LICENSE),
    ] {
        zip.start_file(name, options).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

struct Folder(PathBuf);

impl Folder {
    /// The files of an intact installation, for a test to damage.
    fn new() -> Self {
        let folder = std::env::temp_dir().join(format!("meowcal-core-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        let folder = Self(folder);
        folder.write(PROGRAM, NEW);
        folder.write("meowcal-core.json", metadata().as_bytes());
        folder.write("LICENSE", LICENSE);
        folder
    }

    fn write(&self, name: &str, bytes: &[u8]) {
        std::fs::write(self.0.join(name), bytes).unwrap();
    }

    fn check(&self) -> Result<(), String> {
        reviewed(&self.0.join(PROGRAM))
    }

    fn repair(&self) {
        reserve(&self.0).unwrap();
        replace(&self.0, &archive()).unwrap();
        self.check().unwrap();
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn every_damage_to_the_programs_files_is_found_and_repaired() {
    type Damage = fn(&Folder);
    let cases: [(&str, Damage, &str); 6] = [
        (
            "an update left the old program beside the new metadata",
            |folder| folder.write(PROGRAM, b"the old program"),
            "CORE_RELEASE_RESOURCE_MISMATCH",
        ),
        (
            "the program was only written in part",
            |folder| folder.write(PROGRAM, &NEW[..4]),
            "CORE_RELEASE_RESOURCE_MISMATCH",
        ),
        (
            "security software removed the program",
            |folder| std::fs::remove_file(folder.0.join(PROGRAM)).unwrap(),
            "CORE_RELEASE_RESOURCE_MISSING",
        ),
        (
            "the metadata is missing",
            |folder| std::fs::remove_file(folder.0.join("meowcal-core.json")).unwrap(),
            "CORE_RELEASE_METADATA_MISSING",
        ),
        (
            "the metadata was only written in part",
            |folder| folder.write("meowcal-core.json", b"{"),
            "CORE_RELEASE_METADATA_INVALID",
        ),
        (
            "the license is missing",
            |folder| std::fs::remove_file(folder.0.join("LICENSE")).unwrap(),
            "CORE_RELEASE_RESOURCE_MISSING",
        ),
    ];
    for (name, damage, code) in cases {
        let folder = Folder::new();
        folder.check().expect(name);
        damage(&folder);
        let error = folder.check().expect_err(name);
        assert!(error.starts_with(code), "{name}: {error}");
        folder.repair();
    }
}

#[test]
fn nothing_else_in_the_folder_changes_and_nothing_is_left_behind() {
    let folder = Folder::new();
    folder.write(PROGRAM, b"the old program");
    folder.write("vcruntime140.dll", b"library");
    folder.repair();
    discard_leftovers(&folder.0.join(PROGRAM));
    let mut names: Vec<_> = std::fs::read_dir(&folder.0)
        .unwrap()
        .map(|entry| entry.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    assert_eq!(
        names,
        [
            "LICENSE",
            "meowcal-core.exe",
            "meowcal-core.json",
            "vcruntime140.dll"
        ]
    );
}

#[cfg(windows)]
#[test]
fn a_program_that_still_runs_is_replaced() {
    let folder = Folder::new();
    let program = folder.0.join(PROGRAM);
    let shell = std::env::var_os("ComSpec").expect("ComSpec");
    std::fs::copy(shell, &program).unwrap();
    let mut running = std::process::Command::new(&program)
        .args(["/d", "/q", "/k"])
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::null())
        .spawn()
        .unwrap();

    folder.repair();

    assert!(running.try_wait().unwrap().is_none());
    running.kill().unwrap();
    running.wait().unwrap();
    // The next start removes what could not go while it ran.
    discard_leftovers(&program);
    assert!(!folder.0.join(STAGING).exists());
}

#[test]
fn a_file_that_cannot_take_its_place_leaves_the_old_one() {
    let folder = Folder::new();
    let staging = folder.0.join(STAGING);
    std::fs::create_dir_all(&staging).unwrap();
    assert!(swap(&staging, &folder.0, PROGRAM).is_err());
    folder.check().unwrap();
}

#[test]
fn a_failed_write_keeps_the_cause_that_windows_gave() {
    let code = |raw| {
        let error = file_failure(&io::Error::from_raw_os_error(raw));
        assert!(error.contains(&format!("(os error {raw})")), "{error}");
        error.split(':').next().unwrap().to_owned()
    };
    assert_eq!(code(112), "ENGINE_REPLACE_TARGET");
    assert_eq!(code(32), "ENGINE_FILE_IN_USE");
    assert_eq!(code(225), "CORE_PROGRAM_REMOVED");
}

#[test]
fn the_archive_is_the_pinned_release_on_github_and_on_the_mirror() {
    let (archive, [github, mirror]) = release().unwrap();
    let lock: serde_json::Value = serde_json::from_str(LOCK).unwrap();
    assert_eq!(archive.sha256.len(), 64);
    assert_eq!(github.host_str(), Some("github.com"));
    assert!(github.path().ends_with(&archive.asset));
    assert_eq!(
        mirror.as_str(),
        format!(
            "https://dl.shanxin.dev/meowcal-sub/core/v{}/{}",
            lock["coreVersion"].as_str().unwrap(),
            archive.asset
        )
    );
}

/// A source on this machine that gives every request the same answer.
fn source(status: &'static str, body: Vec<u8>) -> Url {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}/core.zip", listener.local_addr().unwrap());
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { return };
            let mut request = [0; 4096];
            let _ = stream.read(&mut request);
            let head = format!(
                "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body);
        }
    });
    url.parse().unwrap()
}

/// One press on Check & Repair, with these sources in place of the published ones.
async fn press(
    folder: &Folder,
    sources: &[Url],
    store: &Mutex<Option<Kept>>,
    verify: fn(&Path) -> Result<(), String>,
) -> Result<(), String> {
    let program = folder.0.join(PROGRAM);
    let sha256 = hash(&archive());
    put_back(program, sources, &sha256, Arc::new(|_| {}), store, verify).await
}

fn reviewed(program: &Path) -> Result<(), String> {
    core_client::validate_reviewed_resource(program, &hash(NEW), &hash(LICENSE))
}

#[tokio::test]
async fn a_failed_download_leaves_no_trace_and_the_next_try_repairs() {
    let folder = Folder::new();
    folder.write(PROGRAM, b"the old program");
    let store = Mutex::new(None);
    let offline = [source("404 Not Found", Vec::new())];
    let error = press(&folder, &offline, &store, reviewed)
        .await
        .unwrap_err();
    assert!(error.starts_with("ENGINE_DOWNLOAD_HTTP"), "{error}");
    assert!(!folder.0.join(STAGING).exists());
    assert_eq!(
        std::fs::read(folder.0.join(PROGRAM)).unwrap(),
        b"the old program"
    );

    let online = [source("200 OK", archive())];
    press(&folder, &online, &store, reviewed).await.unwrap();
    folder.check().unwrap();
    assert!(store.lock().unwrap().is_none());
}

#[tokio::test]
async fn a_program_that_is_taken_away_again_is_put_back_without_another_download() {
    let folder = Folder::new();
    folder.write(PROGRAM, b"the old program");
    let store = Mutex::new(None);
    let removed = |program: &Path| {
        std::fs::remove_file(program).unwrap();
        reviewed(program)
    };
    let online = [source("200 OK", archive())];
    let error = press(&folder, &online, &store, removed).await.unwrap_err();
    assert!(error.starts_with("CORE_PROGRAM_REMOVED"), "{error}");

    press(&folder, &[], &store, reviewed).await.unwrap();
    folder.check().unwrap();
    assert!(store.lock().unwrap().is_none());
}

async fn fetch(sources: &[Url]) -> (Result<Vec<u8>, String>, Vec<String>) {
    let lines = Arc::new(Mutex::new(Vec::new()));
    let sink = lines.clone();
    let progress: Progress = Arc::new(move |line| sink.lock().unwrap().push(line));
    let result = download(
        sources,
        &hash(&archive()),
        &mut Partial::default(),
        &progress,
    )
    .await;
    let lines = lines.lock().unwrap().clone();
    (result, lines)
}

#[tokio::test]
async fn the_second_source_is_used_when_the_first_refuses_or_sends_another_file() {
    let good = source("200 OK", archive());
    for bad in [
        source("404 Not Found", Vec::new()),
        source("200 OK", b"PK another archive".to_vec()),
    ] {
        let (result, lines) = fetch(&[bad, good.clone()]).await;
        assert_eq!(result.unwrap(), archive());
        assert_eq!(lines.last().unwrap(), "Repair: program 100%");
    }
}

#[tokio::test]
async fn a_failed_download_names_each_source_and_its_cause() {
    let missing = source("404 Not Found", Vec::new());
    let page = source("200 OK", b"<html>Sign in</html>".to_vec());
    let error = fetch(&[missing, page]).await.0.unwrap_err();
    assert_eq!(
        error,
        "ENGINE_DOWNLOAD_PAGE: Runtime from 127.0.0.1: not an archive; \
         ENGINE_DOWNLOAD_HTTP: Runtime from 127.0.0.1: 404 Not Found"
    );
}

#[test]
fn a_percentage_is_reported_once_and_follows_a_restart() {
    let mut percent = Percent::default();
    let started = |received| DownloadEvent::Started {
        content_length: Some(200),
        received,
    };
    assert_eq!(percent.after(&started(100)), Some(50));
    let chunk = DownloadEvent::Progress { chunk_length: 1 };
    assert_eq!(percent.after(&chunk), None);
    assert_eq!(percent.after(&chunk), Some(51));
    assert_eq!(percent.after(&started(0)), Some(0));
    let unknown = DownloadEvent::Started {
        content_length: None,
        received: 0,
    };
    assert_eq!(percent.after(&unknown), None);
}
