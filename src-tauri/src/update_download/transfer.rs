//! One update package, fetched across as many connections as it takes.
//!
//! A connection that stops delivering data is dropped and the transfer
//! resumes from the last byte received with a `Range` request. `If-Range`
//! makes the server send the whole file instead if it changed in between, and
//! a whole file restarts the count. Nothing here judges the bytes: the caller
//! verifies the release signature over the finished package.

use std::time::Duration;

use reqwest::header::{
    HeaderMap, HeaderValue, CONTENT_RANGE, ETAG, IF_RANGE, LAST_MODIFIED, RANGE,
};
use reqwest::{Client, Response, StatusCode, Url};

/// Requests in a row that add no bytes before the source counts as failed.
const MAX_FRUITLESS_ATTEMPTS: u32 = 3;
/// A ceiling on reconnections, so a source that trickles a few bytes per
/// connection still ends.
const MAX_ATTEMPTS: u32 = 12;
const FIRST_RETRY_DELAY: Duration = if cfg!(test) {
    Duration::from_millis(10)
} else {
    Duration::from_secs(1)
};

/// What the frontend's progress handler reads, in the updater plugin's shape.
/// A second `Started` means the transfer began again from byte zero.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(tag = "event", content = "data")]
pub enum DownloadEvent {
    #[serde(rename_all = "camelCase")]
    Started {
        content_length: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        chunk_length: usize,
    },
    Finished,
}

#[derive(Debug, PartialEq)]
pub enum TransferError {
    /// The server answered with a status that retrying will not change.
    Refused(StatusCode),
    /// Connections kept failing or stopped adding data.
    GaveUp { attempts: u32, received: u64 },
}

/// How a response continues the bytes already held.
#[derive(Debug, PartialEq)]
enum Continuation {
    /// The body starts at byte zero. `total` is the whole file's size.
    Whole {
        total: Option<u64>,
    },
    /// The body starts exactly where the held bytes end.
    Rest {
        total: u64,
    },
    /// Discard what is held and ask again from the start.
    Discard,
    /// Ask again for the same range.
    Retry,
    Refused,
}

fn continuation(
    status: StatusCode,
    content_range: Option<&str>,
    length: Option<u64>,
    offset: u64,
) -> Continuation {
    match status {
        StatusCode::OK => Continuation::Whole { total: length },
        StatusCode::PARTIAL_CONTENT if offset > 0 => {
            match content_range.and_then(range_start_and_total) {
                Some((start, total)) if start == offset && total > offset => {
                    Continuation::Rest { total }
                }
                _ => Continuation::Discard,
            }
        }
        StatusCode::PARTIAL_CONTENT | StatusCode::RANGE_NOT_SATISFIABLE => Continuation::Discard,
        status if status.is_server_error() || status == StatusCode::TOO_MANY_REQUESTS => {
            Continuation::Retry
        }
        _ => Continuation::Refused,
    }
}

/// `bytes <start>-<end>/<total>`, with a known total and a range that ends it.
fn range_start_and_total(value: &str) -> Option<(u64, u64)> {
    let (range, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, end) = range.split_once('-')?;
    let (start, end, total) = (
        start.parse::<u64>().ok()?,
        end.parse::<u64>().ok()?,
        total.parse::<u64>().ok()?,
    );
    (start <= end && end.checked_add(1)? == total).then_some((start, total))
}

/// What identifies this exact file to `If-Range`: a strong entity tag, or the
/// modification time when there is none.
fn validator(response: &Response) -> Option<HeaderValue> {
    let headers = response.headers();
    headers
        .get(ETAG)
        .filter(|tag| !tag.as_bytes().starts_with(b"W/"))
        .or_else(|| headers.get(LAST_MODIFIED))
        .cloned()
}

/// Append the body to `bytes` until it ends or fails. Returns whether it ended
/// cleanly and whether it added anything.
async fn read_body(
    response: &mut Response,
    bytes: &mut Vec<u8>,
    emit: &mut impl FnMut(DownloadEvent),
    attempts: u32,
) -> (bool, bool) {
    let mut progressed = false;
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) => {
                progressed |= !chunk.is_empty();
                bytes.extend_from_slice(&chunk);
                emit(DownloadEvent::Progress {
                    chunk_length: chunk.len(),
                });
            }
            Ok(None) => return (true, progressed),
            Err(error) => {
                tracing::warn!(
                    attempts,
                    received = bytes.len(),
                    timeout = error.is_timeout(),
                    "The update download was interrupted"
                );
                return (false, progressed);
            }
        }
    }
}

/// Download `url` with `client`, whose read timeout decides when a quiet
/// connection is given up. `emit` sees every event in order.
pub async fn fetch(
    client: &Client,
    url: &Url,
    headers: &HeaderMap,
    mut emit: impl FnMut(DownloadEvent),
) -> Result<Vec<u8>, TransferError> {
    let mut bytes: Vec<u8> = Vec::new();
    let mut total: Option<u64> = None;
    let mut if_range: Option<HeaderValue> = None;
    let (mut attempts, mut fruitless) = (0, 0);
    let mut delay = FIRST_RETRY_DELAY;
    loop {
        attempts += 1;
        let offset = bytes.len() as u64;
        let mut request = client.get(url.clone()).headers(headers.clone());
        if offset > 0 {
            request = request.header(RANGE, format!("bytes={offset}-"));
            if let Some(value) = &if_range {
                request = request.header(IF_RANGE, value.clone());
            }
        }
        let (mut ended, mut progressed) = (false, false);
        match request.send().await {
            Err(error) => tracing::warn!(
                attempts,
                offset,
                timeout = error.is_timeout(),
                connect = error.is_connect(),
                "The update download could not connect"
            ),
            Ok(mut response) => {
                let status = response.status();
                let content_range = response
                    .headers()
                    .get(CONTENT_RANGE)
                    .and_then(|value| value.to_str().ok());
                let read = match continuation(
                    status,
                    content_range,
                    response.content_length(),
                    offset,
                ) {
                    Continuation::Whole { total: length } => {
                        bytes.clear();
                        total = length;
                        if_range = validator(&response);
                        emit(DownloadEvent::Started {
                            content_length: length,
                        });
                        true
                    }
                    Continuation::Rest { total: length } => {
                        total = Some(length);
                        true
                    }
                    Continuation::Discard => {
                        tracing::warn!(attempts, offset, %status, "The update server sent a range that does not continue the download");
                        bytes.clear();
                        if_range = None;
                        false
                    }
                    Continuation::Retry => {
                        tracing::warn!(attempts, offset, %status, "The update server is unavailable");
                        false
                    }
                    Continuation::Refused => return Err(TransferError::Refused(status)),
                };
                if read {
                    (ended, progressed) =
                        read_body(&mut response, &mut bytes, &mut emit, attempts).await;
                }
            }
        }
        let received = bytes.len() as u64;
        match total {
            Some(size) if received == size => break,
            None if ended => break,
            // More than the server said the file holds: start over.
            Some(size) if received > size => {
                bytes.clear();
                if_range = None;
            }
            _ => {}
        }
        if progressed {
            fruitless = 0;
            delay = FIRST_RETRY_DELAY;
        } else {
            fruitless += 1;
        }
        if fruitless >= MAX_FRUITLESS_ATTEMPTS || attempts >= MAX_ATTEMPTS {
            return Err(TransferError::GaveUp {
                attempts,
                received: bytes.len() as u64,
            });
        }
        tokio::time::sleep(delay).await;
        delay = delay.saturating_mul(2);
    }
    emit(DownloadEvent::Finished);
    Ok(bytes)
}

#[cfg(test)]
#[path = "transfer_tests.rs"]
mod tests;
