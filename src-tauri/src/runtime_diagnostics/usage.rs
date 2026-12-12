//! Optional daily counts (ADR-0013). Only the native worker owns the network
//! path. The webview can change consent or inspect an exact, local preview.
mod queue;
mod summary;
#[cfg(test)]
mod tests;

use crate::app_profile::AppProfile;
use queue::Files;
use reqwest::{Client, StatusCode, Url};
use serde::Serialize;
use std::future::Future;
use std::io;
use std::sync::LazyLock;
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Manager, WebviewWindow};
use tokio::sync::watch;

const ERROR: &str = "USAGE_UNAVAILABLE";
static CANCEL: LazyLock<watch::Sender<bool>> = LazyLock::new(|| watch::channel(false).0);

#[derive(Serialize)]
pub struct UsageStatus {
    available: bool,
    enabled: bool,
    ask: bool,
}

fn destination(
    profile: AppProfile,
    identifier: &str,
    origin: &str,
    deployed: bool,
    disclosed: bool,
) -> Option<Url> {
    if !deployed || profile.identifier() != identifier {
        return None;
    }
    match profile {
        AppProfile::Production | AppProfile::Portable => (),
        AppProfile::Store if disclosed => (),
        _ => return None,
    }
    let mut url = crate::feedback_send::receiver_url(origin)?;
    url.set_path("/v1/usage");
    Some(url)
}

fn endpoint(app: &AppHandle) -> Option<Url> {
    if cfg!(any(test, debug_assertions)) {
        return None;
    }
    destination(
        AppProfile::current(),
        &app.config().identifier,
        crate::feedback_send::receiver_origin(),
        option_env!("MEOWCAL_USAGE_ENABLED") == Some("1"),
        option_env!("MEOWCAL_STORE_USAGE_DISCLOSED") == Some("1"),
    )
}

fn files(app: &AppHandle) -> Result<Files, String> {
    Ok(Files {
        state: app.path().app_data_dir().map_err(|_| ERROR)?,
        logs: crate::app_logging::resolve_log_dir(),
        channel: super::tracker::channel(),
    })
}

fn context(window: &WebviewWindow) -> Result<(Files, bool), String> {
    if !matches!(window.label(), "main" | "foundry-wizard") {
        return Err(ERROR.into());
    }
    let app = window.app_handle();
    Ok((files(app)?, endpoint(app).is_some()))
}

async fn blocking<T: Send + 'static>(
    task: impl FnOnce() -> io::Result<T> + Send + 'static,
) -> Result<T, String> {
    tokio::task::spawn_blocking(task)
        .await
        .map_err(|_| ERROR)?
        .map_err(|_| ERROR.into())
}

fn status(files: &Files, available: bool, prompt: bool) -> io::Result<UsageStatus> {
    files.update(|ledger| {
        // Both surfaces claim the same one-time prompt. Ignoring it is a no.
        let ask = prompt && available && ledger.choice.is_none();
        if ask {
            ledger.choose(false);
        }
        Ok(UsageStatus {
            available,
            enabled: ledger.choice == Some(true),
            ask,
        })
    })
}

#[tauri::command]
pub async fn usage_status(window: WebviewWindow, prompt: bool) -> Result<UsageStatus, String> {
    let (files, available) = context(&window)?;
    blocking(move || status(&files, available, prompt)).await
}

fn choose(files: &Files, cancel: &watch::Sender<bool>, enabled: bool) -> io::Result<()> {
    if !enabled {
        // Also stop a request which has already reserved the day's slot.
        cancel.send_replace(true);
    }
    files.update(|ledger| {
        ledger.choose(enabled);
        Ok(())
    })?;
    if enabled && *cancel.borrow() {
        cancel.send_replace(false);
    }
    Ok(())
}

#[tauri::command]
pub async fn usage_choose(window: WebviewWindow, enabled: bool) -> Result<(), String> {
    let (files, available) = context(&window)?;
    if enabled && !available {
        return Err(ERROR.into());
    }
    blocking(move || choose(&files, &CANCEL, enabled)).await
}

#[tauri::command]
pub async fn usage_preview(window: WebviewWindow) -> Result<Option<String>, String> {
    let (files, _) = context(&window)?;
    blocking(move || files.preview(SystemTime::now())).await
}

enum Outcome {
    Settled,
    Retry,
}

fn request(client: &Client, endpoint: Url, body: String) -> reqwest::Result<reqwest::Request> {
    client
        .post(endpoint)
        .header("Content-Type", "application/json")
        .header("Content-Length", body.len())
        .body(body)
        .build()
}

async fn upload(endpoint: Url, body: String) -> Result<Outcome, reqwest::Error> {
    let client = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(8))
        .timeout(Duration::from_secs(20))
        .build()?;
    let mut response = client.execute(request(&client, endpoint, body)?).await?;
    match response.status() {
        StatusCode::BAD_REQUEST
        | StatusCode::PAYLOAD_TOO_LARGE
        | StatusCode::UNSUPPORTED_MEDIA_TYPE => {
            return Ok(Outcome::Settled);
        }
        StatusCode::OK => (),
        _ => return Ok(Outcome::Retry),
    }
    let mut bytes = Vec::new();
    while let Some(data) = response.chunk().await? {
        if bytes.len() + data.len() > 64 {
            return Ok(Outcome::Retry);
        }
        bytes.extend_from_slice(&data);
    }
    Ok(
        if serde_json::from_slice::<serde_json::Value>(&bytes).is_ok_and(|v| v["accepted"] == true)
        {
            Outcome::Settled
        } else {
            Outcome::Retry
        },
    )
}

async fn deliver<F: Future<Output = Outcome>>(
    files: Files,
    mut cancel: watch::Receiver<bool>,
    now: SystemTime,
    send: impl FnOnce(String) -> F,
) -> Result<(), String> {
    if *cancel.borrow() {
        return Ok(());
    }
    let queue = files.clone();
    let Some(batch) = blocking(move || queue.reserve(now)).await? else {
        return Ok(());
    };
    let id = batch.id;
    let outcome = tokio::select! {
        biased;
        _ = cancel.changed() => return Ok(()),
        result = async { send(batch.body).await } => result,
    };
    if matches!(outcome, Outcome::Settled) {
        blocking(move || {
            files.update(|ledger| {
                ledger.finish(id);
                Ok(())
            })
        })
        .await?;
    }
    Ok(())
}

/// Do not start a worker in builds where the route or disclosure is pending.
/// The daily limit is reserved on disk before handing the body to reqwest.
pub fn start(app: &AppHandle) {
    let Some(url) = endpoint(app) else {
        return;
    };
    let Ok(files) = files(app) else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(30)).await;
        loop {
            let endpoint = url.clone();
            let _ = deliver(
                files.clone(),
                CANCEL.subscribe(),
                SystemTime::now(),
                |body| async move { upload(endpoint, body).await.unwrap_or(Outcome::Retry) },
            )
            .await;
            tokio::time::sleep(Duration::from_secs(300)).await;
        }
    });
}
