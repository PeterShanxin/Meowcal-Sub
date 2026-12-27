use super::*;
use crate::feedback_send::tests::{serve, TIMEOUT};
use axum::{routing::post, Router};
use serde_json::json;

#[test]
fn upload_budget_allows_a_full_report_on_a_512_kibibit_uplink() {
    let max = (36 << 20) + 65536 + 4;
    assert_eq!(upload_timeout(0), Duration::from_secs(40));
    assert!(upload_timeout(max) >= Duration::from_secs((max as u64).div_ceil(64 << 10) + 40));
}

fn report() -> Report {
    Report::new(
        uuid::Uuid::new_v4(),
        "other".into(),
        "A title".into(),
        vec![1],
    )
}

async fn send(url: Url) -> Result<Receipt, SendError> {
    upload(url, &report(), TIMEOUT).await
}

async fn upload_error(
    reply: impl axum::response::IntoResponse + Clone + Send + Sync + 'static,
) -> SendError {
    let app = Router::new().route("/v3/reports", post(move || async move { reply }));
    let (url, server) = serve(app).await;
    let error = send(url).await.err().unwrap();
    server.abort();
    error
}

#[tokio::test]
async fn definitive_replies_keep_their_own_code() {
    for (status, body, code) in [
        (StatusCode::CONFLICT, "{}", "FEEDBACK_DRAFT_CHANGED"),
        (StatusCode::GONE, "{}", "FEEDBACK_DRAFT_EXPIRED"),
        (StatusCode::BAD_REQUEST, "{}", INVALID),
        (
            StatusCode::PAYLOAD_TOO_LARGE,
            r#"{"error":"FEEDBACK_BODY_TOO_LONG"}"#,
            "FEEDBACK_BODY_TOO_LONG",
        ),
        (
            StatusCode::PAYLOAD_TOO_LARGE,
            "Payload too large",
            "FEEDBACK_PAYLOAD_TOO_LARGE",
        ),
    ] {
        assert_eq!(upload_error((status, body)).await, code.into());
    }
}

#[tokio::test]
async fn temporary_replies_carry_the_receiver_wait() {
    let wait = |status, seconds: &'static str| (status, [("retry-after", seconds)]);
    for (error, code, retry_after) in [
        (
            upload_error(wait(StatusCode::SERVICE_UNAVAILABLE, "30")).await,
            PENDING,
            Some(30),
        ),
        (
            upload_error(wait(StatusCode::TOO_MANY_REQUESTS, "45")).await,
            RATE_LIMITED,
            Some(45),
        ),
        (
            upload_error(wait(StatusCode::SERVICE_UNAVAILABLE, "soon")).await,
            PENDING,
            Some(u32::MAX),
        ),
        (
            upload_error(StatusCode::TOO_MANY_REQUESTS).await,
            RATE_LIMITED,
            None,
        ),
        (upload_error(StatusCode::BAD_GATEWAY).await, PENDING, None),
        (
            upload_error(StatusCode::REQUEST_TIMEOUT).await,
            PENDING,
            None,
        ),
    ] {
        assert_eq!(
            (error.code.as_str(), error.retry_after),
            (code, retry_after)
        );
    }
}

#[tokio::test]
async fn an_unreachable_receiver_is_offline() {
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v3/reports", socket.local_addr().unwrap());
    drop(socket);
    assert_eq!(send(url.parse().unwrap()).await.err(), Some(OFFLINE.into()));
}

#[tokio::test]
async fn a_reply_lost_after_the_upload_is_unconfirmed() {
    let socket = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v3/reports", socket.local_addr().unwrap());
    let server = tokio::spawn(async move {
        use tokio::io::AsyncReadExt;
        let (mut stream, _) = socket.accept().await.unwrap();
        assert!(stream.read(&mut [0; 4096]).await.unwrap() > 0);
    });
    assert_eq!(send(url.parse().unwrap()).await.err(), Some(PENDING.into()));
    server.await.unwrap();
}

#[tokio::test]
async fn a_timeout_after_connecting_is_unconfirmed() {
    let app = Router::new().route("/v3/reports", post(std::future::pending::<()>));
    let (url, server) = serve(app).await;
    let limit = Duration::from_millis(200);
    let result = upload(url, &report(), limit).await;
    assert_eq!(result.err(), Some(PENDING.into()));
    server.abort();
}

#[test]
fn the_wait_reaches_the_composer_in_camel_case() {
    let error = SendError {
        code: PENDING.into(),
        retry_after: Some(30),
    };
    assert_eq!(
        serde_json::to_value(error).unwrap(),
        json!({"code": "FEEDBACK_PENDING", "retryAfter": 30})
    );
    assert_eq!(
        serde_json::to_value(SendError::from(OFFLINE)).unwrap(),
        json!({"code": "FEEDBACK_OFFLINE"})
    );
}
