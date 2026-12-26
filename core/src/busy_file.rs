//! File operations that wait for another program to let go of a file.
//!
//! Security software opens a new file to scan it, and Windows refuses to move
//! or remove a file that is open elsewhere. That lasts a moment, but setup used
//! to fail on it after a complete download.
use std::future::Future;
use std::io::{Error, Result};
use std::path::Path;
use std::time::Duration;
use tokio::fs::{self, File, OpenOptions};

const TRIES: usize = 20;
const PAUSE: Duration = Duration::from_millis(250);

const ACCESS_DENIED: i32 = 5;
const SHARING_VIOLATION: i32 = 32;
const LOCK_VIOLATION: i32 = 33;
const DIRECTORY_NOT_EMPTY: i32 = 145;

pub(crate) async fn open(options: &OpenOptions, path: &Path) -> Result<File> {
    patiently(|| options.open(path)).await
}

/// Waits until `path` can be read. A held file is not a damaged one.
pub(crate) async fn readable(path: &Path) -> std::result::Result<(), String> {
    match open(OpenOptions::new().read(true), path).await {
        Err(error) if is_held(&error) => Err(failure("HASH_OPEN", &error)),
        _ => Ok(()),
    }
}

pub(crate) async fn rename(from: &Path, to: &Path) -> Result<()> {
    patiently(|| fs::rename(from, to)).await
}

pub(crate) async fn remove_file(path: &Path) -> Result<()> {
    patiently(|| fs::remove_file(path)).await
}

pub(crate) async fn remove_dir_all(path: &Path) -> Result<()> {
    patiently(|| fs::remove_dir_all(path)).await
}

/// The setup error for an operation that failed after the wait.
pub(crate) fn failure(code: &str, error: &Error) -> String {
    if is_held(error) {
        format!("ENGINE_FILE_IN_USE: {code}: {error}")
    } else {
        format!("{code}: {error}")
    }
}

fn is_held(error: &Error) -> bool {
    cfg!(windows)
        && matches!(
            error.raw_os_error(),
            Some(SHARING_VIOLATION | LOCK_VIOLATION)
        )
}

async fn patiently<T, F: Future<Output = Result<T>>>(operation: impl Fn() -> F) -> Result<T> {
    for _ in 1..TRIES {
        match operation().await {
            Err(error) if may_pass(&error) => tokio::time::sleep(PAUSE).await,
            result => return result,
        }
    }
    operation().await
}

/// Windows reports a file inside an open folder as "access denied", the same
/// as a missing permission, so both wait.
fn may_pass(error: &Error) -> bool {
    is_held(error)
        || cfg!(windows)
            && matches!(
                error.raw_os_error(),
                Some(ACCESS_DENIED | DIRECTORY_NOT_EMPTY)
            )
}
