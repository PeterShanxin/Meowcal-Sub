#[path = "core_client_async.rs"]
mod async_call;
#[path = "core_client_config.rs"]
mod config;
#[path = "core_client_idle.rs"]
pub(crate) mod idle;
#[path = "core_client_ocr.rs"]
mod ocr;
pub(crate) use ocr::{initialize_reader, live_ocr_pid, manage_pack};
pub use ocr::{ocr_initialize_blocking, ocr_languages_blocking, ocr_recognize, preconnect_ocr};
#[path = "core_client_readiness.rs"]
mod readiness;
#[path = "core_client_recovery.rs"]
mod recovery;
#[path = "core_client_request.rs"]
mod request;
#[path = "core_client_transport.rs"]
mod transport;
#[path = "core_client_types.rs"]
mod types;
pub use recovery::{recover_inference, recover_transport, recovering, recovery_failed};

use async_call::call_async;
pub use async_call::{automatic_profile, check_repair, setup_downloads};
pub(crate) use async_call::{complete_with_deadline, read_language_catalog, CUE_TIMEOUT};
pub use config::{
    configure_storage, register, register_headless, select_cpu_only, select_storage_root,
};
use request::call;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use transport::{Failure, KillSwitch, Transport};
pub use types::{CoreInstallPaths, CoreStatus, OcrRecognizeParams, OcrRecognizeResult, StatusPoll};
use types::{HelloResult, OcrInitializeResult, OcrLanguagesResult, Request};

pub(super) const API_VERSION: u32 = meowcal_core::protocol::API_VERSION;
const CORE_VERSION: &str = env!("MEOWCAL_EXPECTED_CORE_VERSION");
pub(super) const CORE_SOURCE_CANDIDATE: bool = cfg!(meowcal_core_source_candidate);
const HELLO_TIMEOUT: Duration = Duration::from_secs(5);
pub const READY_TIMEOUT: Duration = Duration::from_secs(120);

#[derive(Clone)]
struct LaunchConfig {
    executable: PathBuf,
    profile: &'static str,
    storage_root: Option<PathBuf>,
    default_storage_root: Option<PathBuf>,
    child_path: Option<std::ffi::OsString>,
    legacy_roots: Vec<PathBuf>,
    force_cpu: bool,
}

impl LaunchConfig {
    fn resolve_storage_root(&self, selected: Option<PathBuf>) -> Option<PathBuf> {
        selected.or_else(|| self.default_storage_root.clone())
    }
}

static CONFIG: OnceLock<Mutex<Option<LaunchConfig>>> = OnceLock::new();
static TRANSLATION: OnceLock<Mutex<Option<Transport>>> = OnceLock::new();
// An accepted download can run beside a session using its fallback reader.
static PACK_INSTALL: OnceLock<Mutex<Option<Transport>>> = OnceLock::new();
static PACK_INSTALL_KILL: OnceLock<Mutex<Option<Arc<KillSwitch>>>> = OnceLock::new();
static OCR: OnceLock<Mutex<Option<Transport>>> = OnceLock::new();
static TRANSLATION_KILL: OnceLock<Mutex<Option<Arc<KillSwitch>>>> = OnceLock::new();
static OCR_KILL: OnceLock<Mutex<Option<Arc<KillSwitch>>>> = OnceLock::new();

pub fn cached_status() -> Option<CoreStatus> {
    readiness::cached_status()
}

/// Whether the last status Core reported has translation running on the GPU.
pub fn translation_on_gpu() -> bool {
    cached_status()
        .is_some_and(|status| status.ready && status.acceleration.as_deref() == Some("gpu"))
}

pub fn status_blocking() -> Result<CoreStatus, String> {
    call(
        &TRANSLATION,
        "status",
        json!({}),
        Duration::from_secs(5),
        None,
        None,
        false,
    )
}

fn invalidate_readiness() {
    readiness::invalidate();
}

pub async fn status() -> Result<CoreStatus, String> {
    call_async(
        &TRANSLATION,
        "status",
        json!({}),
        Duration::from_secs(5),
        None,
        false,
    )
    .await
}

pub async fn status_if_idle() -> Result<StatusPoll, String> {
    tokio::task::spawn_blocking(|| {
        request::poll_status(
            TRANSLATION.get_or_init(|| Mutex::new(None)),
            &TRANSLATION_KILL,
            Duration::from_secs(5),
        )
    })
    .await
    .map_err(|error| format!("CORE_TASK_FAILED: {error}"))?
}

pub async fn install(progress: Arc<dyn Fn(String) + Send + Sync>) -> Result<CoreStatus, String> {
    call_async(
        &TRANSLATION,
        "install",
        json!({}),
        Duration::from_secs(30 * 60 + 15),
        Some(progress),
        false,
    )
    .await
}

pub fn ready_blocking(timeout: Duration) -> Result<CoreStatus, String> {
    let _activity = idle::activity();
    recovery::clear_failure();
    call(&TRANSLATION, "ready", json!({}), timeout, None, None, false)
}

pub type Progress = Arc<dyn Fn(String) + Send + Sync>;
/// Readiness can include Automatic calibration, so its progress always reaches the
/// app log as well as `progress`.
pub async fn ready(timeout: Duration, progress: Option<Progress>) -> Result<CoreStatus, String> {
    recovery::clear_failure();
    let report: Progress = Arc::new(move |message: String| {
        tracing::info!(%message, "Core readiness");
        if let Some(progress) = &progress {
            progress(message);
        }
    });
    call_async(
        &TRANSLATION,
        "ready",
        json!({}),
        timeout,
        Some(report),
        false,
    )
    .await
}

pub async fn complete(request: Value, timeout_ms: u64) -> Result<Value, String> {
    complete_with_deadline(request, timeout_ms, None).await
}

pub fn owned_pid() -> Option<u32> {
    TRANSLATION
        .get()
        .and_then(|slot| slot.lock().ok())
        .and_then(|slot| slot.as_ref().map(Transport::pid))
}

pub fn shutdown_owned() {
    stop_engines();
    release_pack_process();
}

fn stop_engines() {
    recovery::cancel();
    invalidate_readiness();
    shutdown_slot(&TRANSLATION, &TRANSLATION_KILL);
    shutdown_slot(&OCR, &OCR_KILL);
}

/// Ends the pack process. It holds no state between requests, and ending it
/// while a request runs cancels that request; Core resumes the partial file.
pub(crate) fn release_pack_process() {
    shutdown_slot(&PACK_INSTALL, &PACK_INSTALL_KILL);
}

/// Ends the OCR worker, which retains its recognizer pack until it exits.
/// A pack replacement or removal needs the worker not to hold the pack.
pub(crate) fn release_ocr_worker() {
    shutdown_slot(&OCR, &OCR_KILL);
}

/// Stops Core so the next request starts one with a changed configuration.
/// Unlike `shutdown_owned`, which ends recovery for app exit and update
/// handoff, a running session can still start the replacement (#245). A pack
/// download is independent of the engine configuration and keeps running.
fn restart_engines() {
    stop_engines();
    recovery::clear_failure();
}

/// A changed storage root also ends a download into the previous one.
fn restart_owned() {
    shutdown_owned();
    recovery::clear_failure();
}

fn spawn_initialized(
    kill_slot: &OnceLock<Mutex<Option<Arc<KillSwitch>>>>,
    deadline: Instant,
    method: &str,
    cancelled: Option<&Arc<AtomicBool>>,
) -> Result<Transport, String> {
    let config = CONFIG
        .get()
        .and_then(|value| value.lock().ok())
        .and_then(|value| value.clone())
        .ok_or_else(|| "CORE_NOT_REGISTERED".to_string())?;
    let mut command = crate::windowless_command::std_command(&config.executable);
    if let Some(path) = &config.child_path {
        command.env("PATH", path);
    }
    let mut process = Transport::spawn_command(command)?;
    process.cpu_only = config.force_cpu;
    *kill_slot
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "CORE_KILL_LOCK_POISONED".to_string())? = Some(process.kill_switch());
    if cancelled.is_some_and(|flag| flag.load(Ordering::SeqCst)) {
        process.kill_and_wait();
        clear_kill(kill_slot);
        return Err("CORE_REQUEST_CANCELLED".to_string());
    }
    let hello = hello_params(&config, recovery::cpu_locked());
    let hello_timeout = match remaining(deadline, method) {
        Ok(remaining) => remaining.min(HELLO_TIMEOUT),
        Err(error) => {
            process.kill_and_wait();
            clear_kill(kill_slot);
            return Err(error);
        }
    };
    let result = process
        .request("hello", hello, hello_timeout, None, cancelled)
        .map_err(failure_message);
    let result = match result {
        Ok(result) => result,
        Err(error) => {
            process.kill_and_wait();
            clear_kill(kill_slot);
            return Err(error);
        }
    };
    let hello: HelloResult = serde_json::from_value(result).map_err(|error| {
        process.kill_and_wait();
        clear_kill(kill_slot);
        format!("CORE_HELLO_INVALID: {error}")
    })?;
    if !hello_is_compatible(&hello, CORE_VERSION) {
        process.kill_and_wait();
        clear_kill(kill_slot);
        return Err(format!("CORE_INCOMPATIBLE: expected version {CORE_VERSION}, API {API_VERSION}, and required capabilities"));
    }
    process.automatic_profile = hello.capabilities.iter().any(|c| c == "automaticProfile");
    process.install_activity = hello
        .capabilities
        .iter()
        .any(|value| value == meowcal_core::protocol::INSTALL_ACTIVITY_CAPABILITY);
    Ok(process)
}

fn hello_params(config: &LaunchConfig, gpu_failed: bool) -> Value {
    let mut hello = json!({"client":"sub1","profile":config.profile,"expectedVersion":CORE_VERSION,"storageRoot":config.storage_root,"legacyRoots":config.legacy_roots});
    if config.force_cpu || gpu_failed {
        hello["forceCpu"] = json!(true);
    }
    hello
}

/// Core reports a CPU lock - `cpuLocked` in status, or its CPU lock progress
/// event - for any CPU-latched process, including one started with `forceCpu`
/// because the setting asked for it, which never ran on GPU. Only the rest is a
/// GPU failure.
fn cpu_lock_is_gpu_failure(cpu_locked: bool, started_cpu_only: bool) -> bool {
    cpu_locked && !started_cpu_only
}

fn hello_is_compatible(hello: &HelloResult, expected_version: &str) -> bool {
    hello.version == expected_version
        && hello.api == API_VERSION
        && hello
            .capabilities
            .iter()
            .any(|c| c == meowcal_core::language_catalog::CAPABILITY)
        && meowcal_core::protocol::CAPABILITIES
            .iter()
            .all(|required| hello.capabilities.iter().any(|actual| actual == required))
}

fn remaining(deadline: Instant, method: &str) -> Result<Duration, String> {
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        Err(format!("CORE_REQUEST_TIMEOUT: {method}"))
    } else {
        Ok(remaining)
    }
}

fn shutdown_slot(
    slot: &'static OnceLock<Mutex<Option<Transport>>>,
    kill_slot: &OnceLock<Mutex<Option<Arc<KillSwitch>>>>,
) {
    let Some(slot) = slot.get() else { return };
    let Ok(mut guard) = slot.try_lock() else {
        kill_current(kill_slot);
        return;
    };
    stop_process(&mut guard, kill_slot);
}

fn stop_process(
    guard: &mut Option<Transport>,
    kill_slot: &OnceLock<Mutex<Option<Arc<KillSwitch>>>>,
) {
    if let Some(process) = guard.as_mut() {
        let _ = process.request("shutdown", json!({}), Duration::from_secs(2), None, None);
        process.kill_and_wait();
    }
    *guard = None;
    clear_kill(kill_slot);
}

fn clear_process(
    guard: &mut Option<Transport>,
    kill_slot: &OnceLock<Mutex<Option<Arc<KillSwitch>>>>,
) {
    if std::ptr::eq(kill_slot, &TRANSLATION_KILL) {
        invalidate_readiness();
    }
    if let Some(process) = guard.as_mut() {
        process.kill_and_wait();
    }
    *guard = None;
    clear_kill(kill_slot);
}

fn kill_slot_for(
    slot: &'static OnceLock<Mutex<Option<Transport>>>,
) -> &'static OnceLock<Mutex<Option<Arc<KillSwitch>>>> {
    if std::ptr::eq(slot, &TRANSLATION) {
        &TRANSLATION_KILL
    } else if std::ptr::eq(slot, &PACK_INSTALL) {
        &PACK_INSTALL_KILL
    } else {
        &OCR_KILL
    }
}

fn fatal_remote(code: &str) -> bool {
    matches!(
        code,
        "OCR_TIMEOUT" | "INSTALL_TIMEOUT" | "READY_TIMEOUT" | "OCR_PROCESS_UNUSABLE"
    )
}

fn failure_message(error: Failure) -> String {
    match error {
        Failure::Remote { code, message } => format!("CORE_{code}: {message}"),
        Failure::Fatal(message) => message,
    }
}

fn kill_current(slot: &OnceLock<Mutex<Option<Arc<KillSwitch>>>>) {
    if let Some(kill) = slot
        .get()
        .and_then(|slot| slot.lock().ok())
        .and_then(|slot| slot.clone())
    {
        kill.kill();
    }
}

fn clear_kill(slot: &OnceLock<Mutex<Option<Arc<KillSwitch>>>>) {
    if let Some(slot) = slot.get() {
        if let Ok(mut slot) = slot.lock() {
            *slot = None;
        }
    }
}

#[cfg(test)]
#[path = "core_client_readiness_tests.rs"]
mod readiness_tests;

#[cfg(test)]
#[path = "core_client_tests.rs"]
pub(crate) mod tests;
