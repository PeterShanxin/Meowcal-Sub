use super::tests::{report, serve};
use super::*;
use crate::feedback::outbox::tests::TestDir;
use axum::{body::Bytes, http::HeaderMap, http::StatusCode, routing::post, Json, Router};
use serde_json::json;

/// A receiver that answers each upload with the next status and records the upload.
type Uploads = std::sync::Arc<std::sync::Mutex<Vec<(String, String, Bytes)>>>;

async fn receiver(replies: &'static [StatusCode]) -> (Url, Uploads) {
    let uploads = Uploads::default();
    let received = uploads.clone();
    let app = Router::new().route(
        "/v3/reports",
        post(move |headers: HeaderMap, body: Bytes| async move {
            let header = |name: &str| headers[name].to_str().unwrap().to_owned();
            let mut received = received.lock().unwrap();
            received.push((header("x-report-id"), header("x-app-version"), body));
            (
                replies[received.len() - 1],
                Json(json!({"issueNumber":184})),
            )
        }),
    );
    (serve(app).await.0, uploads)
}

fn waiting(version: &str) -> (TestDir, Outbox, Report) {
    let (dir, outbox) = TestDir::new();
    let mut report = report(Uuid::new_v4(), b"confirmed upload".to_vec());
    report.version = version.into();
    outbox.keep(report.id, &report);
    (dir, outbox, report)
}

#[tokio::test]
async fn a_report_from_before_a_restart_is_sent_unchanged_until_it_is_posted() {
    let (url, uploads) = receiver(&[StatusCode::BAD_GATEWAY, StatusCode::OK]).await;
    let (_dir, outbox, report) = waiting("0.18.2");
    let error = resume(&outbox, url.clone(), report.id).await.err().unwrap();
    assert_eq!(error, "FEEDBACK_PENDING".into());
    let (_, receipt) = resume(&outbox, url, report.id).await.unwrap();
    assert_eq!(receipt.issue_number, 184);
    assert!(outbox.load(report.id).await.is_none());
    let upload = (report.id.to_string(), report.version, report.payload.into());
    assert_eq!(*uploads.lock().unwrap(), [upload.clone(), upload]);
}

#[tokio::test]
async fn an_expired_upload_is_sent_again_as_a_new_report() {
    let (url, uploads) = receiver(&[StatusCode::GONE, StatusCode::OK]).await;
    let (_dir, outbox, report) = waiting("0.18.2");
    resume(&outbox, url, report.id).await.unwrap();
    let uploads = uploads.lock().unwrap();
    assert_eq!(uploads[0].0, report.id.to_string());
    assert_ne!(uploads[1].0, uploads[0].0);
    assert_eq!(uploads[1].2, uploads[0].2);
}

#[tokio::test]
async fn a_refused_report_does_not_wait_any_longer() {
    let (url, _) = receiver(&[StatusCode::BAD_REQUEST]).await;
    let (_dir, outbox, report) = waiting("0.18.2");
    assert!(resume(&outbox, url.clone(), report.id).await.is_err());
    // Nothing is left to send.
    assert_eq!(
        resume(&outbox, url, report.id).await.err(),
        Some(INVALID.into())
    );
}

#[tokio::test]
async fn a_report_cancelled_during_an_expired_upload_is_not_sent_again() {
    let (_dir, outbox, report) = waiting("0.18.2");
    let (cancelled, id) = (outbox.clone(), report.id);
    let app = Router::new().route(
        "/v3/reports",
        post(move || async move {
            cancelled.remove(vec![id]).await;
            StatusCode::GONE
        }),
    );
    let (url, _) = serve(app).await;
    let error = resume(&outbox, url, id).await.err().unwrap();
    assert_eq!(error, PENDING.into());
    assert!(outbox.load(id).await.is_none());
}
