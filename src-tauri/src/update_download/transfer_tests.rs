use super::*;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const PACKAGE_SIZE: usize = 64 * 1024;
const ETAG_VALUE: &str = "\"package-1\"";

fn package() -> Vec<u8> {
    (0..PACKAGE_SIZE).map(|index| (index % 251) as u8).collect()
}

/// How the test server answers one request: a raw head, the body bytes it
/// sends, and whether it then holds the connection open without sending more.
struct Answer {
    head: String,
    body: Vec<u8>,
    stall: bool,
}

fn whole(body: &[u8], sent: usize) -> Answer {
    Answer {
        head: format!(
            "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nETag: {ETAG_VALUE}\r\n",
            body.len()
        ),
        body: body[..sent].to_vec(),
        stall: false,
    }
}

fn rest(body: &[u8], start: usize) -> Answer {
    Answer {
        head: format!(
            "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {start}-{}/{}\r\nETag: {ETAG_VALUE}\r\n",
            body.len() - start,
            body.len() - 1,
            body.len()
        ),
        body: body[start..].to_vec(),
        stall: false,
    }
}

fn status(line: &str) -> Answer {
    Answer {
        head: format!("HTTP/1.1 {line}\r\nContent-Length: 0\r\n"),
        body: Vec::new(),
        stall: false,
    }
}

/// The `Range` start a request asked for, if any.
fn range_start(request: &str) -> Option<usize> {
    request
        .lines()
        .find_map(|line| {
            line.to_ascii_lowercase()
                .strip_prefix("range: bytes=")
                .map(str::to_owned)
        })
        .and_then(|value| value.trim_end_matches('-').parse().ok())
}

/// Serve each request with `answer(index, request)`, closing the connection
/// after the body unless it stalls. Returns the URL and every request's head.
async fn serve(
    answer: impl Fn(usize, &str) -> Answer + Send + Sync + 'static,
) -> (Url, Arc<Mutex<Vec<String>>>) {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/package.exe", listener.local_addr().unwrap())
        .parse()
        .unwrap();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let seen = requests.clone();
    tokio::spawn(async move {
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut head = Vec::new();
            let mut byte = [0u8; 1];
            while !head.ends_with(b"\r\n\r\n") {
                if socket.read(&mut byte).await.unwrap_or(0) == 0 {
                    break;
                }
                head.push(byte[0]);
            }
            let request = String::from_utf8_lossy(&head).into_owned();
            let index = {
                let mut seen = seen.lock().unwrap();
                seen.push(request.clone());
                seen.len() - 1
            };
            let reply = answer(index, &request);
            let _ = socket
                .write_all(format!("{}Connection: close\r\n\r\n", reply.head).as_bytes())
                .await;
            let _ = socket.write_all(&reply.body).await;
            let _ = socket.flush().await;
            if reply.stall {
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_secs(30)).await;
                    drop(socket);
                });
            }
        }
    });
    (url, requests)
}

fn client() -> Client {
    Client::builder()
        .read_timeout(Duration::from_millis(300))
        .build()
        .unwrap()
}

async fn download(url: &Url) -> (Result<Vec<u8>, TransferError>, Vec<DownloadEvent>) {
    go_on(url, &mut Partial::default()).await
}

/// The next source or try, with what the one before it left.
async fn go_on(
    url: &Url,
    partial: &mut Partial,
) -> (Result<Vec<u8>, TransferError>, Vec<DownloadEvent>) {
    let mut events = Vec::new();
    let result = fetch_verified(
        &client(),
        url,
        &HeaderMap::new(),
        partial,
        |bytes| bytes == package(),
        |event| events.push(event),
    )
    .await;
    (result, events)
}

fn received(events: &[DownloadEvent]) -> usize {
    events
        .iter()
        .map(|event| match event {
            DownloadEvent::Progress { chunk_length } => *chunk_length,
            _ => 0,
        })
        .sum()
}

#[tokio::test]
async fn a_dropped_connection_resumes_from_the_last_byte() {
    let body = package();
    let served = body.clone();
    let (url, requests) = serve(move |index, request| match range_start(request) {
        None if index == 0 => whole(&served, PACKAGE_SIZE / 3),
        Some(start) => rest(&served, start),
        None => status("500 Internal Server Error"),
    })
    .await;

    let (result, events) = download(&url).await;

    assert_eq!(result.unwrap(), body);
    assert_eq!(
        events.first(),
        Some(&DownloadEvent::Started {
            content_length: Some(PACKAGE_SIZE as u64),
            received: 0,
        })
    );
    assert_eq!(events.last(), Some(&DownloadEvent::Finished));
    assert_eq!(
        events
            .iter()
            .filter(|event| matches!(event, DownloadEvent::Started { .. }))
            .count(),
        1
    );
    assert_eq!(received(&events), PACKAGE_SIZE);
    let requests = requests.lock().unwrap();
    assert_eq!(requests.len(), 2);
    let resumed = requests[1].to_ascii_lowercase();
    assert!(resumed.contains(&format!("range: bytes={}-", PACKAGE_SIZE / 3)));
    assert!(resumed.contains(&format!("if-range: {}", ETAG_VALUE.to_ascii_lowercase())));
}

#[tokio::test]
async fn a_connection_that_goes_quiet_is_dropped_and_resumed() {
    let body = package();
    let served = body.clone();
    let (url, requests) = serve(move |_, request| match range_start(request) {
        None => Answer {
            stall: true,
            ..whole(&served, PACKAGE_SIZE / 2)
        },
        Some(start) => rest(&served, start),
    })
    .await;

    let (result, events) = download(&url).await;

    assert_eq!(result.unwrap(), body);
    assert_eq!(received(&events), PACKAGE_SIZE);
    assert_eq!(requests.lock().unwrap().len(), 2);
}

#[tokio::test]
async fn a_server_that_ignores_the_range_starts_the_count_again() {
    let body = package();
    let served = body.clone();
    let (url, _) = serve(move |index, _| {
        whole(
            &served,
            if index == 0 {
                PACKAGE_SIZE / 4
            } else {
                PACKAGE_SIZE
            },
        )
    })
    .await;

    let (result, events) = download(&url).await;

    assert_eq!(result.unwrap(), body);
    let starts: Vec<_> = events
        .iter()
        .enumerate()
        .filter(|(_, event)| matches!(event, DownloadEvent::Started { .. }))
        .map(|(index, _)| index)
        .collect();
    assert_eq!(starts.len(), 2);
    assert_eq!(received(&events[starts[1]..]), PACKAGE_SIZE);
}

#[tokio::test]
async fn a_range_that_does_not_continue_the_bytes_is_discarded() {
    let body = package();
    let served = body.clone();
    let (url, requests) = serve(move |index, _| match index {
        0 => whole(&served, PACKAGE_SIZE / 2),
        // Claims to continue, but from the wrong offset.
        1 => rest(&served, PACKAGE_SIZE / 4),
        _ => whole(&served, PACKAGE_SIZE),
    })
    .await;

    let (result, _) = download(&url).await;

    assert_eq!(result.unwrap(), body);
    let requests = requests.lock().unwrap();
    assert_eq!(requests.len(), 3);
    assert_eq!(range_start(&requests[2]), None);
}

#[tokio::test]
async fn a_source_that_stops_adding_bytes_gives_up() {
    let body = package();
    let served = body.clone();
    let (url, requests) = serve(move |index, _| {
        if index == 0 {
            whole(&served, PACKAGE_SIZE / 2)
        } else {
            status("503 Service Unavailable")
        }
    })
    .await;

    let (result, events) = download(&url).await;

    assert_eq!(
        result,
        Err(TransferError::GaveUp {
            attempts: 1 + MAX_FRUITLESS_ATTEMPTS,
            received: (PACKAGE_SIZE / 2) as u64
        })
    );
    assert!(!events.contains(&DownloadEvent::Finished));
    assert_eq!(
        requests.lock().unwrap().len(),
        1 + MAX_FRUITLESS_ATTEMPTS as usize
    );
}

#[tokio::test]
async fn a_refusal_is_not_retried() {
    let (url, requests) = serve(|_, _| status("404 Not Found")).await;

    let (result, events) = download(&url).await;

    assert_eq!(result, Err(TransferError::Refused(StatusCode::NOT_FOUND)));
    let nothing_kept = DownloadEvent::Started {
        content_length: None,
        received: 0,
    };
    assert_eq!(events, [nothing_kept]);
    assert_eq!(requests.lock().unwrap().len(), 1);
}

#[test]
fn only_a_range_that_ends_the_file_at_the_held_offset_continues_it() {
    let partial = StatusCode::PARTIAL_CONTENT;
    assert_eq!(
        continuation(partial, Some("bytes 10-99/100"), Some(90), 10, None),
        Continuation::Rest { total: 100 }
    );
    for range in [
        None,
        Some("bytes 0-99/100"),
        Some("bytes 10-49/100"),
        Some("bytes 10-99/*"),
        Some("items 10-99/100"),
    ] {
        assert_eq!(
            continuation(partial, range, None, 10, None),
            Continuation::Discard,
            "{range:?}"
        );
    }
    assert_eq!(
        continuation(partial, Some("bytes 0-99/100"), Some(100), 0, None),
        Continuation::Discard
    );
    assert_eq!(
        continuation(StatusCode::RANGE_NOT_SATISFIABLE, None, None, 10, None),
        Continuation::Discard
    );
}

#[test]
fn a_whole_response_restarts_and_server_trouble_is_retried() {
    assert_eq!(
        continuation(StatusCode::OK, None, Some(100), 10, None),
        Continuation::Whole { total: Some(100) }
    );
    for code in [500, 502, 503, 429] {
        assert_eq!(
            continuation(StatusCode::from_u16(code).unwrap(), None, None, 10, None),
            Continuation::Retry
        );
    }
    for code in [403, 404, 410] {
        assert_eq!(
            continuation(StatusCode::from_u16(code).unwrap(), None, None, 0, None),
            Continuation::Refused
        );
    }
}

#[test]
fn progress_events_have_the_updater_plugins_shape() {
    let events = [
        DownloadEvent::Started {
            content_length: Some(3),
            received: 1,
        },
        DownloadEvent::Progress { chunk_length: 3 },
        DownloadEvent::Finished,
    ];
    assert_eq!(
        serde_json::to_value(events).unwrap(),
        serde_json::json!([
            { "event": "Started", "data": { "contentLength": 3, "received": 1 } },
            { "event": "Progress", "data": { "chunkLength": 3 } },
            { "event": "Finished" }
        ])
    );
}

#[path = "resume_tests.rs"]
mod resume;
