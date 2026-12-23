use super::*;
use axum::{body::Bytes, http::HeaderMap, routing::post, Json, Router};
use reqwest::StatusCode;
use serde_json::{json, Value};
use std::io::{Cursor, Read};
use std::time::Duration;

#[test]
fn destination_is_a_build_owned_https_origin() {
    let public = age::x25519::Identity::generate().to_public().to_string();
    for origin in [
        "",
        "http://localhost",
        "https://user@example.com",
        "https://example.com/a",
        "https://example.com/?q=foo",
        "https://example.com/#section",
    ] {
        assert!(Destination::new(origin, &public).is_err());
    }
    assert!(Destination::new("https://example.com", "unconfigured").is_err());
    assert_eq!(
        Destination::new("https://example.com", &public)
            .unwrap()
            .endpoint
            .path(),
        "/v3/reports"
    );
}

fn draft() -> Value {
    json!({"requestId":Uuid::new_v4(), "snapshotId":"fixture", "type":"translation",
        "description":"A fictional report", "publicReport":{"title":"A title", "basic":true},
        "materialIds":[], "files":[], "privateFiles":[]})
}

fn file(name: &str, mime: &str, size: usize) -> Value {
    json!({"name":name,"type":mime,"size":size})
}

/// The report of the fixture draft with `id`.
pub(super) fn report(id: Uuid) -> FeedbackRequest {
    let mut request = draft();
    request["requestId"] = json!(id);
    serde_json::from_value(request).unwrap()
}

fn encode(draft: &Value, data: &[u8], recipient: &Recipient) -> Result<Vec<u8>, String> {
    let json = serde_json::to_vec(draft).unwrap();
    let mut raw = (json.len() as u32).to_be_bytes().to_vec();
    raw.extend(json);
    raw.extend(data);
    let (request, data) = payload::decode(&raw)?;
    payload::build(&request, data, recipient)
}

pub(super) const TIMEOUT: Duration = Duration::from_secs(10);

pub(super) async fn serve(app: Router) -> (Url, tokio::task::JoinHandle<()>) {
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url: Url = format!("http://{}/v3/reports", socket.local_addr().unwrap())
        .parse()
        .unwrap();
    let server = tokio::spawn(async move { axum::serve(socket, app).await.unwrap() });
    (url, server)
}

#[tokio::test]
async fn upload_delivers_public_bytes_and_a_separate_encrypted_zip() {
    let team = age::x25519::Identity::generate();
    let mut request = draft();
    let id = Uuid::new_v4();
    request["requestId"] = json!(id);
    let png = b"\x89PNG\r\n\x1a\nexample";
    request["files"] = json!([
        file("frame.png", "image/png", png.len()),
        file("example.dat", "application/octet-stream", 2)
    ]);
    request["privateFiles"] = json!([
        file("notes.txt", "application/octet-stream", 6),
        file("notes.txt", "application/octet-stream", 1)
    ]);
    request["description"] = json!("![Moon](attachment:0)");
    let payload = encode(
        &request,
        &[&png[..], b"ABsecret!"].concat(),
        &team.to_public(),
    )
    .unwrap();
    let length = payload.len();
    let app = Router::new().route(
        "/v3/reports",
        post(move |headers: HeaderMap, body: Bytes| async move {
            assert_eq!(headers["x-report-id"], id.to_string());
            assert_eq!(headers["x-report-type"], "translation");
            assert_eq!(headers["x-app-version"], env!("CARGO_PKG_VERSION"));
            assert_eq!(headers["content-length"], length.to_string());
            let len = u32::from_be_bytes(body[..4].try_into().unwrap()) as usize;
            let header: Value = serde_json::from_slice(&body[4..4 + len]).unwrap();
            assert_eq!(
                header,
                json!({"title":"A title", "description":"![Moon](attachment:0)", "basic":true,
            "encrypted":2,"files":request["files"]})
            );
            assert_eq!(&body[4 + len..4 + len + png.len()], png);
            assert_eq!(&body[4 + len + png.len()..][..2], b"AB");
            let cipher = &body[4 + len + png.len() + 2..];
            assert!(cipher.starts_with(b"age-encryption.org/v1\n"));
            assert!(!body.windows(9).any(|s| s == b"notes.txt"));
            let plain = age::decrypt(&team, cipher).unwrap();
            let mut zip = zip::ZipArchive::new(Cursor::new(plain)).unwrap();
            assert_eq!(zip.len(), 2);
            for (i, content) in ["secret", "!"].iter().enumerate() {
                let mut text = String::new();
                zip.by_name(&format!("attachments/{}/notes.txt", i + 1))
                    .unwrap()
                    .read_to_string(&mut text)
                    .unwrap();
                assert_eq!(text, *content);
            }
            Json(json!({"issueNumber":184}))
        }),
    );
    let (url, server) = serve(app).await;
    assert_eq!(
        upload(url, &report(id), payload, TIMEOUT)
            .await
            .unwrap()
            .issue_number,
        184
    );
    server.abort();
}

#[test]
fn zero_items_end_at_the_metadata_boundary() {
    let body = encode(
        &draft(),
        &[],
        &age::x25519::Identity::generate().to_public(),
    )
    .unwrap();
    assert_eq!(
        u32::from_be_bytes(body[..4].try_into().unwrap()) as usize,
        body.len() - 4
    );
    assert_eq!(
        serde_json::from_slice::<Value>(&body[4..]).unwrap()["encrypted"],
        0
    );
}

#[test]
fn attachment_limits_and_untrusted_ipc_are_checked_before_upload() {
    let key = age::x25519::Identity::generate().to_public();
    let mut req = draft();
    let binary = "application/octet-stream";
    for name in ["../escape", "C:log", "..", "a\\u{85}b", "a/b", "a\\\\b"] {
        req["privateFiles"] = json!([file(name, binary, 1)]);
        assert_eq!(encode(&req, b"x", &key).unwrap_err(), "FEEDBACK_FILE_NAME");
    }
    req["privateFiles"] = json!(vec![file("a", binary, 0); 65]);
    assert_eq!(
        encode(&req, &[], &key).unwrap_err(),
        "FEEDBACK_PRIVATE_COUNT"
    );
    req["privateFiles"] = json!([]);
    req["files"] = json!(vec![file("a", binary, 1); 9]);
    assert_eq!(
        encode(&req, &[], &key).unwrap_err(),
        "FEEDBACK_PUBLIC_COUNT"
    );
    for (meta, data, error) in [
        (file("a", "image/gif", 1), &b"x"[..], "FEEDBACK_FILE_TYPE"),
        (file("a", "text/html", 1), b"x", "FEEDBACK_FILE_TYPE"),
        (file("a", binary, 0), b"", "FEEDBACK_PUBLIC_FILE_SIZE"),
        (
            file("a", binary, (10 << 20) + 1),
            b"",
            "FEEDBACK_PUBLIC_FILE_SIZE",
        ),
        (file("a", binary, 2), b"x", INVALID),
        (file("a", binary, 1), b"xy", INVALID),
    ] {
        req["files"] = json!([meta]);
        assert_eq!(encode(&req, data, &key).unwrap_err(), error);
    }
    req["files"] = json!([
        file("a", binary, 10 << 20),
        file("b", binary, 10 << 20),
        file("c", binary, 1)
    ]);
    assert_eq!(
        encode(&req, &vec![0; (20 << 20) + 1], &key).unwrap_err(),
        "FEEDBACK_PUBLIC_TOTAL"
    );
    req["files"] = json!([]);
    req["description"] = json!("[missing](attachment:0)");
    assert_eq!(encode(&req, &[], &key).unwrap_err(), "FEEDBACK_REFERENCE");
    req["description"] = json!("fixture");
    req["privateFiles"] = json!([file("a", binary, 16 << 20)]);
    assert_eq!(encode(&req, &vec![0; 16 << 20], &key).unwrap_err(), LARGE);
    assert!(payload::decode(&[0, 1, 0, 0]).is_err());
}

#[test]
fn encrypted_count_includes_selected_materials_but_excludes_generated_zip_metadata() {
    let team = age::x25519::Identity::generate();
    let mut req = draft();
    req["materialIds"] = json!(["translation"]);
    req["snapshotId"] = json!(crate::feedback::preview_with_translation());
    req["privateFiles"] = json!([file("night.txt", "application/octet-stream", 1)]);
    let body = encode(&req, b"x", &team.to_public()).unwrap();
    let end = 4 + u32::from_be_bytes(body[..4].try_into().unwrap()) as usize;
    let meta: Value = serde_json::from_slice(&body[4..end]).unwrap();
    assert_eq!(meta["encrypted"], 2);
    let mut zip =
        zip::ZipArchive::new(Cursor::new(age::decrypt(&team, &body[end..]).unwrap())).unwrap();
    assert_eq!(zip.len(), 3);
    for member in [
        "translation.txt",
        "diagnostics.json",
        "attachments/1/night.txt",
    ] {
        assert!(zip.by_name(member).is_ok());
    }
    req["materialIds"] = json!(["translation", "translation"]);
    assert_eq!(
        encode(&req, b"x", &team.to_public()).unwrap_err(),
        "FEEDBACK_INVALID_SELECTION"
    );
}

#[test]
fn the_runtime_record_reaches_only_the_encrypted_archive_and_can_be_removed() {
    let team = age::x25519::Identity::generate();
    let record = serde_json::to_value(crate::runtime_diagnostics::fixture()).unwrap();
    let mut req = draft();
    req["snapshotId"] = json!(crate::feedback::runtime::preview_with_record(
        crate::runtime_diagnostics::fixture()
    ));
    req["materialIds"] = json!(["runtime"]);
    let body = encode(&req, b"", &team.to_public()).unwrap();
    let end = 4 + u32::from_be_bytes(body[..4].try_into().unwrap()) as usize;
    let public = &body[4..end];
    let meta: Value = serde_json::from_slice(public).unwrap();
    assert_eq!(meta["encrypted"], 1);
    assert_eq!(
        meta,
        json!({"title":"A title","description":"A fictional report","basic":true,
            "encrypted":1,"files":[]})
    );
    for text in [
        "fictional-model",
        "windowsBuild",
        "TRANSLATION_TIMEOUT",
        "npu",
    ] {
        assert!(!body[..end]
            .windows(text.len())
            .any(|w| w == text.as_bytes()));
    }
    let mut zip =
        zip::ZipArchive::new(Cursor::new(age::decrypt(&team, &body[end..]).unwrap())).unwrap();
    assert_eq!(zip.len(), 1);
    let mut text = String::new();
    zip.by_name("diagnostics.json")
        .unwrap()
        .read_to_string(&mut text)
        .unwrap();
    assert_eq!(
        serde_json::from_str::<Value>(&text).unwrap()["runtime"],
        record
    );

    req["materialIds"] = json!([]);
    let removed = encode(&req, b"", &team.to_public()).unwrap();
    let end = 4 + u32::from_be_bytes(removed[..4].try_into().unwrap()) as usize;
    assert_eq!(
        removed.len(),
        end,
        "nothing is encrypted once the record is removed"
    );
    assert!(!removed.windows(7).any(|w| w == b"runtime"));
}

#[tokio::test]
async fn unchanged_retry_keeps_the_request_id_and_exact_public_wire_bytes() {
    let key = age::x25519::Identity::generate().to_public();
    let mut request = draft();
    let id: Uuid = serde_json::from_value(request["requestId"].clone()).unwrap();
    request["files"] = json!([
        file("a.dat", "application/octet-stream", 2),
        file("b.dat", "application/octet-stream", 3)
    ]);
    request["privateFiles"] = json!([file("notes", "application/octet-stream", 1)]);
    let attempts = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
    let received = attempts.clone();
    let app = Router::new().route(
        "/v3/reports",
        post(move |headers: HeaderMap, body: Bytes| {
            let received = received.clone();
            async move {
                assert_eq!(headers["x-report-id"], id.to_string());
                let end = 4 + u32::from_be_bytes(body[..4].try_into().unwrap()) as usize + 5;
                assert_eq!(&body[end - 5..end], b"12abc");
                assert!(body[end..].starts_with(b"age-encryption.org/v1"));
                let mut received = received.lock().unwrap();
                received.push(body.slice(..end));
                if received.len() == 1 {
                    (StatusCode::SERVICE_UNAVAILABLE, Json(json!({})))
                } else {
                    (StatusCode::OK, Json(json!({"issueNumber":184})))
                }
            }
        }),
    );
    let (url, server) = serve(app).await;
    let first = encode(&request, b"12abc!", &key).unwrap();
    assert_eq!(
        upload(url.clone(), &report(id), first, TIMEOUT)
            .await
            .err()
            .unwrap(),
        "FEEDBACK_PENDING".into()
    );
    let retry = encode(&request, b"12abc!", &key).unwrap();
    assert_eq!(
        upload(url, &report(id), retry, TIMEOUT)
            .await
            .unwrap()
            .issue_number,
        184
    );
    server.abort();
    let attempts = attempts.lock().unwrap();
    assert_eq!(attempts.len(), 2);
    assert_eq!(attempts[0], attempts[1]);
}

#[test]
fn a_report_from_before_a_restart_keeps_its_public_part_and_version() {
    let team = age::x25519::Identity::generate();
    let open = |body: &[u8]| {
        let end = 4 + u32::from_be_bytes(body[..4].try_into().unwrap()) as usize;
        let zip = Cursor::new(age::decrypt(&team, &body[end..]).unwrap());
        let zip = zip::ZipArchive::new(zip).unwrap();
        let mut names: Vec<_> = zip
            .file_names()
            .map(|name| name.unwrap().into_owned())
            .collect();
        names.sort();
        (body[..end].to_vec(), names)
    };
    let mut req = draft();
    req["privateFiles"] = json!([file("night.txt", "application/octet-stream", 1)]);
    req["materialIds"] = json!(["translation"]);
    req["snapshotId"] = json!(crate::feedback::preview_with_translation());
    let (public, _) = open(&encode(&req, b"x", &team.to_public()).unwrap());

    req["snapshotId"] = json!("");
    req["materialIds"] = json!([]);
    req["resend"] = json!({"version": "0.18.1", "encrypted": 2});
    let (again, names) = open(&encode(&req, b"x", &team.to_public()).unwrap());
    assert_eq!(again, public);
    assert_eq!(names, ["attachments/1/night.txt", "items-not-saved.txt"]);
    let resent: FeedbackRequest = serde_json::from_value(req.clone()).unwrap();
    assert_eq!(resent.version(), "0.18.1");

    for (version, encrypted) in [("0.18", 2), ("0.18.1\n", 2), ("0.18.+1", 2), ("0.18.1", 0)] {
        req["resend"] = json!({"version": version, "encrypted": encrypted});
        let result = encode(&req, b"x", &team.to_public());
        assert_eq!(result.unwrap_err(), INVALID, "{version}, {encrypted}");
    }
}

#[test]
fn receipt_reports_history_outcome_to_the_ui() {
    let receipt = Receipt {
        issue_number: 482,
        saved_to_history: true,
    };
    assert_eq!(
        serde_json::to_value(receipt).unwrap(),
        json!({"issueNumber": 482, "savedToHistory": true})
    );
}
