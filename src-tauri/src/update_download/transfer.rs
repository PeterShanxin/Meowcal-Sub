//! One update package, fetched across as many connections as it takes.
//!
//! A connection that stops delivering data is dropped and the transfer
//! resumes from the last byte received with a `Range` request. `If-Range`
//! makes the server send the whole file instead if it changed in between, and
//! a whole file restarts the count. A failed transfer leaves its bytes in
//! [`Partial`], so another source or a later try goes on from them. The
//! caller supplies the check of the finished package, and a package that was
//! put together from such a part and fails it is fetched again from zero.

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
/// `received` is what an earlier transfer already holds. A later `Started`
/// replaces the count: the transfer began again, or another source went on.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
#[serde(tag = "event", content = "data")]
pub enum DownloadEvent {
    #[serde(rename_all = "camelCase")]
    Started {
        content_length: Option<u64>,
        received: u64,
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
    /// A package fetched from this source alone failed its check.
    Unverified,
}

/// The bytes of one package that have arrived so far. The caller must use it
/// for that package only.
#[derive(Default)]
pub struct Partial {
    bytes: Vec<u8>,
    total: Option<u64>,
    /// What `If-Range` sends, and the only address it means something to.
    validator: Option<(Url, HeaderValue)>,
    /// Whether an earlier transfer left the first bytes, so that a package
    /// that fails its check can still be fetched whole from this source.
    inherited: bool,
}

impl Partial {
    /// Start again from zero. The longest part given up goes to `spare`, so
    /// that a restart that fails early does not cost it.
    fn restart(&mut self, total: Option<u64>, spare: &mut Partial) {
        let given_up = std::mem::take(self);
        if given_up.bytes.len() > spare.bytes.len() {
            *spare = given_up;
        }
        self.total = total;
    }

    fn held(&self) -> DownloadEvent {
        DownloadEvent::Started {
            content_length: self.total,
            received: self.bytes.len() as u64,
        }
    }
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
    known_total: Option<u64>,
) -> Continuation {
    match status {
        StatusCode::OK => Continuation::Whole { total: length },
        StatusCode::PARTIAL_CONTENT if offset > 0 => {
            match content_range.and_then(range_start_and_total) {
                Some((start, total))
                    if start == offset
                        && total > offset
                        && known_total.is_none_or(|known| known == total) =>
                {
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

/// Bring `partial` to the whole file at `url`. `client`'s read timeout decides
/// when a quiet connection is given up. `emit` sees every event in order. On
/// an error, `partial` holds what arrived.
async fn fetch(
    client: &Client,
    url: &Url,
    headers: &HeaderMap,
    partial: &mut Partial,
    spare: &mut Partial,
    emit: &mut impl FnMut(DownloadEvent),
) -> Result<(), TransferError> {
    if !partial.bytes.is_empty() {
        emit(partial.held());
    }
    let (mut attempts, mut fruitless) = (0, 0);
    let mut delay = FIRST_RETRY_DELAY;
    loop {
        attempts += 1;
        let offset = partial.bytes.len() as u64;
        let mut request = client.get(url.clone()).headers(headers.clone());
        if offset > 0 {
            request = request.header(RANGE, format!("bytes={offset}-"));
            if let Some((_, value)) = partial.validator.as_ref().filter(|(at, _)| at == url) {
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
                    partial.total,
                ) {
                    Continuation::Whole { total } => {
                        partial.restart(total, spare);
                        emit(DownloadEvent::Started {
                            content_length: total,
                            received: 0,
                        });
                        true
                    }
                    Continuation::Rest { total } => {
                        partial.total = Some(total);
                        true
                    }
                    Continuation::Discard => {
                        tracing::warn!(attempts, offset, %status, "The update server sent a range that does not continue the download");
                        partial.restart(None, spare);
                        false
                    }
                    Continuation::Retry => {
                        tracing::warn!(attempts, offset, %status, "The update server is unavailable");
                        false
                    }
                    Continuation::Refused => return Err(TransferError::Refused(status)),
                };
                if read {
                    partial.validator = validator(&response).map(|value| (url.clone(), value));
                    (ended, progressed) =
                        read_body(&mut response, &mut partial.bytes, emit, attempts).await;
                }
            }
        }
        let received = partial.bytes.len() as u64;
        match partial.total {
            Some(size) if received == size => return Ok(()),
            None if ended => return Ok(()),
            // More than the server said the file holds: start over.
            Some(size) if received > size => *partial = Partial::default(),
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
                received: partial.bytes.len() as u64,
            });
        }
        tokio::time::sleep(delay).await;
        delay = delay.saturating_mul(2);
    }
}

async fn fetch_until_verified(
    client: &Client,
    url: &Url,
    headers: &HeaderMap,
    partial: &mut Partial,
    spare: &mut Partial,
    verify: impl Fn(&[u8]) -> bool,
    emit: &mut impl FnMut(DownloadEvent),
) -> Result<Vec<u8>, TransferError> {
    loop {
        partial.inherited = !partial.bytes.is_empty();
        fetch(client, url, headers, partial, spare, emit).await?;
        let package = std::mem::take(partial);
        if verify(&package.bytes) {
            return Ok(package.bytes);
        }
        if !package.inherited {
            return Err(TransferError::Unverified);
        }
        // The inherited bytes may be the wrong ones, so nothing older is kept.
        *spare = Partial::default();
        tracing::warn!("The resumed update package failed its check and is fetched again");
    }
}

/// Download the package at `url`, going on from `partial`, and return it only
/// if `verify` accepts the whole of it. `Finished` follows that check. After
/// an error, a last `Started` says how much is kept for the next try.
pub async fn fetch_verified(
    client: &Client,
    url: &Url,
    headers: &HeaderMap,
    partial: &mut Partial,
    verify: impl Fn(&[u8]) -> bool,
    mut emit: impl FnMut(DownloadEvent),
) -> Result<Vec<u8>, TransferError> {
    let mut spare = Partial::default();
    let result =
        fetch_until_verified(client, url, headers, partial, &mut spare, verify, &mut emit).await;
    if matches!(result, Err(TransferError::Unverified)) {
        *partial = Partial::default();
    } else if result.is_err() && spare.bytes.len() > partial.bytes.len() {
        *partial = spare;
    }
    emit(match result {
        Ok(_) => DownloadEvent::Finished,
        Err(_) => partial.held(),
    });
    result
}

#[cfg(test)]
#[path = "transfer_tests.rs"]
mod tests;
