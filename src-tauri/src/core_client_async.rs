use serde::de::DeserializeOwned;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use super::{idle, recovering, recovery_failed, Request, Transport, TRANSLATION};
use serde_json::{json, Value};

pub(super) fn spawn_initialized(
    kill_slot: &OnceLock<Mutex<Option<Arc<super::KillSwitch>>>>,
    deadline: Instant,
    method: &str,
    cancelled: Option<&Arc<AtomicBool>>,
) -> Result<Transport, String> {
    let config = launch_config()?;
    let process = super::spawn_with(config.clone(), kill_slot, deadline, method, cancelled)?;
    // Storage may have changed before this launch registered its kill handle.
    if config != launch_config()? {
        super::clear_kill(kill_slot);
        return Err("CORE_REQUEST_CANCELLED".into());
    }
    Ok(process)
}

fn launch_config() -> Result<super::LaunchConfig, String> {
    super::CONFIG
        .get()
        .and_then(|value| value.lock().ok())
        .and_then(|value| value.clone())
        .ok_or_else(|| "CORE_NOT_REGISTERED".to_string())
}

// A quote for another volume must not switch the live reader or translation workers.
pub(crate) async fn setup_downloads_at(
    base: Option<std::path::PathBuf>,
) -> Result<Option<Value>, String> {
    let mut config = launch_config()?;
    if config.storage_root == base {
        return setup_downloads().await;
    }
    tokio::task::spawn_blocking(move || {
        config.storage_root = config.resolve_storage_root(base);
        config.legacy_roots.clear();
        let deadline = Instant::now() + super::HELLO_TIMEOUT;
        let mut probe = super::spawn_with(config, &OnceLock::new(), deadline, "status", None)?;
        let status = probe
            .request("status", json!({}), super::HELLO_TIMEOUT, None, None)
            .map_err(super::failure_message)?;
        Ok(status
            .get("downloads")
            .filter(|value| value.is_object())
            .cloned())
    })
    .await
    .map_err(|e| e.to_string())?
}

pub(crate) fn cancel_install() {
    super::kill_current(&super::TRANSLATION_KILL);
}

pub(crate) const CUE_TIMEOUT: &str = "CORE_CUE_TIMEOUT";

// The OCR connection stays available while a model operation holds TRANSLATION.
pub(crate) async fn read_language_catalog() -> Result<crate::language_catalog::Catalog, String> {
    call_async(
        &super::OCR,
        "languages",
        json!({}),
        Duration::from_secs(5),
        None,
        false,
    )
    .await
}

pub async fn check_repair(
    require_translation: bool,
    allow_download: bool,
    progress: Arc<dyn Fn(String) + Send + Sync>,
) -> Result<Value, String> {
    let report: Value = call_async(
        &TRANSLATION,
        "checkRepair",
        json!({"requireTranslation":require_translation, "allowDownload":allow_download}),
        Duration::from_secs(if allow_download { 5500 } else { 330 }),
        Some(progress),
        false,
    )
    .await?;
    if matches!(
        report["translation"]["state"].as_str(),
        Some("healthy" | "restored")
    ) {
        super::recovery::clear_failure();
    }
    Ok(report)
}

pub async fn automatic_profile(
    action: Option<&str>,
    progress: Arc<dyn Fn(String) + Send + Sync>,
) -> Result<Value, String> {
    let (method, params, secs) = match action {
        None => ("automaticProfile", json!({}), 5),
        Some(action @ ("claim" | "skip")) => ("configureAutomatic", json!({"action":action}), 5),
        Some("download") => ("configureAutomatic", json!({"action":"download"}), 3800),
        Some("calibrate") => ("configureAutomatic", json!({"action":"calibrate"}), 120),
        _ => return Err("INVALID_AUTOMATIC_ACTION".into()),
    };
    call_async(
        &TRANSLATION,
        method,
        params,
        Duration::from_secs(secs),
        Some(progress),
        false,
    )
    .await
}

/// Core's `status.downloads`: what an install would fetch, for Setup to list
/// with exact sizes. `None` from a Core that does not report it.
pub async fn setup_downloads() -> Result<Option<Value>, String> {
    let status: Value = call_async(
        &TRANSLATION,
        "status",
        json!({}),
        Duration::from_secs(5),
        None,
        false,
    )
    .await?;
    Ok(status
        .get("downloads")
        .filter(|value| value.is_object())
        .cloned())
}

pub(crate) async fn complete_with_deadline(
    request: Value,
    timeout_ms: u64,
    deadline: Option<Instant>,
) -> Result<Value, String> {
    if recovering() {
        return Err("CORE_INFERENCE_RECOVERING: Translation engine is recovering".into());
    }
    if recovery_failed() {
        return Err("CORE_INFERENCE_FAILED: Retry the engine explicitly".into());
    }
    let timeout_ms = timeout_ms.clamp(1, 90_000);
    call_async(
        &TRANSLATION,
        "complete",
        Request::completion(request, timeout_ms, deadline),
        Duration::from_millis(timeout_ms + 2_000),
        None,
        true,
    )
    .await
}

pub(super) fn call_async<T: DeserializeOwned + Send + 'static>(
    slot: &'static OnceLock<Mutex<Option<Transport>>>,
    method: &'static str,
    params: impl Into<Request>,
    timeout: Duration,
    progress: Option<Arc<dyn Fn(String) + Send + Sync>>,
    drain_active_on_drop: bool,
) -> impl std::future::Future<Output = Result<T, String>> {
    let params = params.into();
    let model_use = if std::ptr::eq(slot, &TRANSLATION) {
        idle::request_model_use(method, params.params["action"].as_str())
    } else {
        None
    };
    let activity = model_use.is_some().then(idle::activity);
    let maintenance = model_use == Some(idle::ModelUse::Maintenance);
    let cancelled = Arc::new(AtomicBool::new(false));
    let worker_cancelled = cancelled.clone();
    let install = if maintenance || (model_use.is_some() && method == "install") {
        super::readiness::Install::begin().map(Some)
    } else {
        Ok(None)
    };
    let task = tokio::task::spawn_blocking(move || {
        let _activity = activity;
        let _install = install?;
        super::call(
            slot,
            method,
            params,
            timeout,
            progress.as_deref(),
            Some(&worker_cancelled),
            drain_active_on_drop,
        )
    });
    async move {
        // The caller still holds the session transition lock. The worker's
        // activity keeps the model warm if cancellation leaves it draining.
        let _maintenance = maintenance.then(|| scopeguard::guard((), |_| idle::arm_release()));
        let mut guard = CancelOnDrop {
            flag: cancelled,
            armed: true,
        };
        let result = task
            .await
            .map_err(|error| format!("CORE_TASK_FAILED: {error}"))?;
        guard.armed = false;
        result
    }
}

struct CancelOnDrop {
    flag: Arc<AtomicBool>,
    armed: bool,
}

impl Drop for CancelOnDrop {
    fn drop(&mut self) {
        if self.armed {
            self.flag.store(true, Ordering::SeqCst);
        }
    }
}
