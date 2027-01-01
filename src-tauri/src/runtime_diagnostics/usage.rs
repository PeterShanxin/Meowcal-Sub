//! Optional daily counts (ADR-0013). Only the native worker owns the network
//! path. The webview can change consent or inspect an exact, local preview.
mod installation;
mod queue;
mod summary;
#[cfg(test)]
mod tests;
mod unsaved;

use crate::app_profile::AppProfile;
use queue::Files;
use reqwest::{Client, StatusCode, Url};
use serde::Serialize;
use std::future::Future;
use std::io;
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, SystemTime};
use tauri::{AppHandle, Manager, WebviewWindow};
use tokio::sync::watch;

const ERROR: &str = "USAGE_UNAVAILABLE";
static ACTIVE: OnceLock<Files> = OnceLock::new();

// Distribution identity alone is not proof that a build was published. The
// release owner must separately authorize this exact stable version and channel.
fn authorized_build(profile: AppProfile, version: &str, channel: &str) -> bool {
    version == env!("CARGO_PKG_VERSION")
        && summary::valid_version(version)
        && matches!(
            (profile, channel),
            (AppProfile::Production, "direct")
                | (AppProfile::Portable, "portable")
                | (AppProfile::Store, "store")
        )
}

fn isolated_run(present: impl Fn(&str) -> bool) -> bool {
    [
        "MEOWCAL_USAGE_DISABLED",
        "MEOWCAL_QA",
        "MEOWCAL_AUTOMATION",
        "CI",
        "MEOWCAL_EVAL_TRACE",
        "MEOWCAL_EVAL_CONFIG",
        "MEOWCAL_EVAL_READER",
        "MEOWCAL_BAND_LOG",
        "MEOWCAL_LOG_DIR",
        "MEOWCAL_CORE_EXECUTABLE",
        "MEOWCAL_CORE_TEST_STORAGE",
        "MEOWCAL_CPU_TEST_STORE",
        "MEOWCAL_HTTP_PORT",
        "MEOWCAL_FRONTEND_PORT",
        "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
    ]
    .into_iter()
    .any(present)
}

// Only an eligible native process can enroll its completed sessions. An
// unmarked file never becomes eligible just because the next run is official.
// `path` is None when logging is Off and the record was not saved.
pub(super) fn completed(
    path: Option<&std::path::Path>,
    record: &super::Record,
    started: SystemTime,
) {
    if let Some(files) = ACTIVE.get() {
        let _ = files.enroll(path, record, started);
    }
}
static CANCEL: LazyLock<watch::Sender<()>> = LazyLock::new(|| watch::channel(()).0);

#[derive(Serialize)]
pub struct UsageStatus {
    available: bool,
    enabled: bool,
    ask: bool,
    reinvite: bool,
    installation_consent: bool,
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
    url.set_path("/v2/usage");
    Some(url)
}

fn endpoint(app: &AppHandle) -> Option<Url> {
    if cfg!(any(
        test,
        debug_assertions,
        feature = "ocr-reader-eval",
        feature = "test-windows",
        feature = "core-source-candidate"
    )) || !authorized_build(
        AppProfile::current(),
        option_env!("MEOWCAL_USAGE_RELEASE_VERSION").unwrap_or_default(),
        option_env!("MEOWCAL_USAGE_RELEASE_CHANNEL").unwrap_or_default(),
    ) || isolated_run(|name| std::env::var_os(name).is_some())
    {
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
    static UNSAVED: LazyLock<Arc<Mutex<unsaved::Unsaved>>> = LazyLock::new(Arc::default);
    Ok(Files {
        state: app.path().app_data_dir().map_err(|_| ERROR)?,
        logs: crate::app_logging::resolve_log_dir(),
        channel: super::tracker::channel(),
        unsaved: Arc::clone(&UNSAVED),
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
    if !available {
        // An internal launch must not inspect or change production consent.
        return Ok(UsageStatus {
            available,
            enabled: false,
            ask: false,
            reinvite: false,
            installation_consent: false,
        });
    }
    files.update(|ledger| {
        // Both surfaces claim the same one-time notice. A recorded off choice is never changed.
        let legacy = ledger.choice == Some(true) && !ledger.installation_consent;
        let ask =
            prompt && (ledger.choice.is_none() || (legacy && !ledger.installation_notice_seen));
        Ok(UsageStatus {
            available,
            enabled: ledger.choice == Some(true),
            ask,
            reinvite: prompt && ledger.choice == Some(false) && !ledger.installation_notice_seen,
            installation_consent: ledger.installation_consent,
        })
    })
}

#[tauri::command]
pub async fn usage_status(window: WebviewWindow, prompt: bool) -> Result<UsageStatus, String> {
    let (files, available) = context(&window)?;
    let home = window.label() == "main";
    blocking(move || {
        let mut result = status(&files, available, prompt)?;
        result.reinvite &= home;
        Ok(result)
    })
    .await
}

// The frontend calls this only after the default-on notice is rendered. A
// prior or concurrent explicit off choice always wins; merely reading status
// or opening a preview cannot enable sharing.
fn notice_shown(files: &Files) -> io::Result<bool> {
    files.update(|ledger| {
        let legacy = ledger.choice == Some(true) && !ledger.installation_consent;
        if ledger.choice.is_none() || (legacy && !ledger.installation_notice_seen) {
            ledger.choose(true);
        }
        Ok(ledger.choice == Some(true) && ledger.installation_consent)
    })
}

#[tauri::command]
pub async fn usage_notice_shown(window: WebviewWindow) -> Result<bool, String> {
    let (files, available) = context(&window)?;
    if !available {
        return Err(ERROR.into());
    }
    blocking(move || notice_shown(&files)).await
}

// Claim the optional Home invitation only after it has rendered. A legacy
// off choice remains off; this is not an enrollment or migration.
fn reinvite_shown(files: &Files) -> io::Result<bool> {
    files.update(|ledger| {
        let shown = ledger.choice == Some(false) && !ledger.installation_notice_seen;
        if shown {
            ledger.installation_notice_seen = true;
        }
        Ok(shown)
    })
}

#[tauri::command]
pub async fn usage_reinvite_shown(window: WebviewWindow) -> Result<bool, String> {
    let (files, available) = context(&window)?;
    if !available || window.label() != "main" {
        return Err(ERROR.into());
    }
    blocking(move || reinvite_shown(&files)).await
}

fn choose(files: &Files, cancel: &watch::Sender<()>, enabled: bool) -> io::Result<()> {
    if !enabled {
        // Also stop a request which has already reserved the day's slot.
        cancel.send_replace(());
    }
    files.choose(enabled)?;
    if !enabled {
        // The opt-out is already durable. Only acknowledge it after any
        // sender in this profile has dropped its request future.
        drop(files.delivery_lock()?);
    }
    Ok(())
}

#[tauri::command]
pub async fn usage_choose(window: WebviewWindow, enabled: bool) -> Result<(), String> {
    let (files, available) = context(&window)?;
    if !available {
        return Err(ERROR.into());
    }
    blocking(move || choose(&files, &CANCEL, enabled)).await
}

#[tauri::command]
pub async fn usage_preview(window: WebviewWindow) -> Result<Option<String>, String> {
    let (files, available) = context(&window)?;
    if !available {
        return Ok(None);
    }
    blocking(move || files.preview(SystemTime::now())).await
}

enum Outcome {
    Settled,
    Retry,
}

fn request(client: &Client, mut endpoint: Url, body: String) -> reqwest::Result<reqwest::Request> {
    if serde_json::from_str::<serde_json::Value>(&body).is_ok_and(|value| value["schema"] == 3) {
        endpoint.set_path("/v3/usage");
    }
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
    cancel: watch::Receiver<()>,
    now: SystemTime,
    send: impl FnOnce(String) -> F,
) -> Result<(), String> {
    let queue = files.clone();
    let Some(batch) = blocking(move || queue.reserve(now)).await? else {
        return Ok(());
    };
    send_reserved(files, cancel, batch, send).await
}

// A second running app has a different watch channel. Check its persisted
// choice before starting and throughout the short lifetime of a request.
// A new opt-in cannot revive a batch revoked by an intervening opt-out.
async fn revoked(files: Files, id: uuid::Uuid) {
    loop {
        tokio::time::sleep(Duration::from_millis(100)).await;
        let queue = files.clone();
        if !matches!(blocking(move || queue.authorized(id)).await, Ok(true)) {
            return;
        }
    }
}

async fn send_reserved<F: Future<Output = Outcome>>(
    files: Files,
    mut cancel: watch::Receiver<()>,
    batch: summary::Batch,
    send: impl FnOnce(String) -> F,
) -> Result<(), String> {
    let id = batch.id;
    let queue = files.clone();
    let Some(guard) = blocking(move || {
        let guard = queue.delivery_lock()?;
        Ok(queue.authorized(id)?.then_some(guard))
    })
    .await?
    else {
        return Ok(());
    };
    let outcome = tokio::select! {
        biased;
        _ = cancel.changed() => return Ok(()),
        _ = revoked(files.clone(), id) => return Ok(()),
        result = async { send(batch.body).await } => result,
    };
    drop(guard);
    if matches!(outcome, Outcome::Settled) {
        blocking(move || files.finish(id)).await?;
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
    if ACTIVE.set(files.clone()).is_err() {
        return;
    }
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
