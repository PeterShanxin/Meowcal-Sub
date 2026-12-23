//! Decides whether a source's answer is the requested file, before any of it
//! reaches the partial file.
use super::range::resumed_size;
use super::DownloadError;
use reqwest::{header, Response, StatusCode};
use std::path::Path;

pub(super) struct Body {
    /// The bytes continue the partial file instead of replacing it.
    pub resumed: bool,
    pub total: Option<u64>,
    /// The source did not say how long its answer is.
    pub unsized_body: bool,
}

pub(super) enum Refusal {
    /// The source does not continue at the requested byte. It can still send
    /// the whole file.
    CannotResume,
    Failed(DownloadError),
}

/// `artifact` names the download and its configured host for the message.
pub(super) fn inspect(
    response: &Response,
    artifact: &str,
    existing: u64,
    expected: Option<u64>,
) -> Result<Body, Refusal> {
    let status = response.status();
    let unavailable = |message| Err(Refusal::Failed(DownloadError::Unavailable(message)));
    match status {
        StatusCode::PARTIAL_CONTENT => match resumed_size(response, existing, expected) {
            Some(total) => Ok(Body {
                resumed: true,
                total: Some(total),
                unsized_body: false,
            }),
            None if existing > 0 => Err(Refusal::CannotResume),
            None => unavailable(format!(
                "ENGINE_DOWNLOAD_RANGE: {artifact}: unexpected Content-Range"
            )),
        },
        StatusCode::RANGE_NOT_SATISFIABLE if existing > 0 => Err(Refusal::CannotResume),
        StatusCode::OK => whole_file(response, artifact, expected),
        StatusCode::NETWORK_AUTHENTICATION_REQUIRED => unavailable(sign_in_page(artifact)),
        status => {
            let message = format!("ENGINE_DOWNLOAD_HTTP: {artifact}: {status}");
            let temporary = status.is_server_error()
                || matches!(
                    status,
                    StatusCode::REQUEST_TIMEOUT | StatusCode::TOO_MANY_REQUESTS
                );
            Err(Refusal::Failed(if temporary {
                DownloadError::Retry(message)
            } else {
                DownloadError::Unavailable(message)
            }))
        }
    }
}

fn whole_file(response: &Response, artifact: &str, expected: Option<u64>) -> Result<Body, Refusal> {
    let length = response.content_length();
    if let Some(expected) = expected.filter(|&size| length != Some(size)) {
        // Hotel, campus and company networks answer any address with their
        // sign-in page and status 200.
        let page = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|kind| kind.to_str().ok())
            .is_some_and(|kind| {
                kind.trim_start()
                    .to_ascii_lowercase()
                    .starts_with("text/html")
            });
        let refusal = match length {
            _ if page => Some(sign_in_page(artifact)),
            Some(length) => Some(format!(
                "ENGINE_DOWNLOAD_INCOMPLETE: {artifact}: expected {expected} bytes, offered {length}"
            )),
            None => None,
        };
        if let Some(message) = refusal {
            return Err(Refusal::Failed(DownloadError::Unavailable(message)));
        }
    }
    Ok(Body {
        resumed: false,
        total: expected.or(length),
        unsized_body: length.is_none(),
    })
}

fn sign_in_page(artifact: &str) -> String {
    format!("ENGINE_DOWNLOAD_PAGE: {artifact}: the network answered with a web page")
}

/// Removes the start of an answer that broke off without ever saying how long it
/// is: it can be a web page, and a retry must not append to that. No page
/// reaches this size, so a longer part is the file and stays.
pub(super) struct Unproven<'a>(pub(super) &'a Path);

const LARGEST_PAGE: u64 = 1024 * 1024;

impl Drop for Unproven<'_> {
    fn drop(&mut self) {
        if std::fs::metadata(self.0).is_ok_and(|file| file.len() < LARGEST_PAGE) {
            let _ = std::fs::remove_file(self.0);
        }
    }
}
