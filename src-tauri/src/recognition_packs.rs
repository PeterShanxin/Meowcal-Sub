//! Install, cancel and remove recognizer packs (ADR-0012) for Settings and Home.
use crate::app_state::AppState;
use crate::language_catalog::{self, Pack};
use crate::sync_utils::lock_or_recover;
use serde::Serialize;
use std::future::Future;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Notify;

pub const CANCELLED: &str = "PACK_INSTALL_CANCELLED";
pub const BUSY: &str = "PACK_OPERATION_BUSY";
const IN_USE: &str = "OCR_PACK_IN_USE";

/// One pack operation at a time, so Settings, Home and Check & Repair cannot
/// replace each other's files.
static OPERATION: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static ACTIVE: Mutex<Option<Active>> = Mutex::new(None);

struct Active {
    id: String,
    cancel: Arc<Notify>,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Event {
    Started,
    Progress { line: String },
    Finished,
    Failed { error: String },
    Cancelled,
}

pub type Emit = Arc<dyn Fn(&str, Event) + Send + Sync>;
type Progress = Arc<dyn Fn(String) + Send + Sync>;

pub fn emitter(app: &AppHandle) -> Emit {
    let app = app.clone();
    Arc::new(move |id, event| {
        let mut payload = serde_json::to_value(event).unwrap_or_default();
        payload["id"] = id.into();
        let _ = app.emit("recognition-pack", payload);
    })
}

/// Downloads or replaces a pack. Core verifies the file before it replaces a
/// damaged copy, and resumes a partial download.
pub async fn install<F, Fut>(id: &str, emit: Emit, run: F) -> Result<(), String>
where
    F: FnOnce(Progress) -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    let _operation = OPERATION.try_lock().map_err(|_| BUSY.to_string())?;
    let cancel = Arc::new(Notify::new());
    *lock_or_recover(&ACTIVE) = Some(Active {
        id: id.to_owned(),
        cancel: cancel.clone(),
    });
    let _active = scopeguard::guard((), |()| *lock_or_recover(&ACTIVE) = None);
    emit(id, Event::Started);
    let progress: Progress = {
        let emit = emit.clone();
        let id = id.to_owned();
        Arc::new(move |line| emit(&id, Event::Progress { line }))
    };
    let result = tokio::select! {
        result = run(progress) => result,
        () = cancel.notified() => Err(CANCELLED.to_string()),
    };
    // A cancelled request leaves its process behind until it is ended here.
    let _ = tokio::task::spawn_blocking(crate::core_client::release_pack_process).await;
    emit(
        id,
        match &result {
            Ok(()) => Event::Finished,
            Err(error) if error == CANCELLED => Event::Cancelled,
            Err(error) => Event::Failed {
                error: error.clone(),
            },
        },
    );
    result
}

/// Stops the running download. Core keeps the partial file for the next try.
pub fn cancel() -> bool {
    match lock_or_recover(&ACTIVE).as_ref() {
        Some(active) => {
            active.cancel.notify_one();
            true
        }
        None => false,
    }
}

fn active_id() -> Option<String> {
    lock_or_recover(&ACTIVE).as_ref().map(|a| a.id.clone())
}

pub(crate) async fn install_pack(app: &AppHandle, id: &str) -> Result<(), String> {
    let pack = id.to_owned();
    install(id, emitter(app), move |progress| async move {
        crate::core_client::manage_pack("ocrPackInstall", &pack, Some(progress)).await
    })
    .await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PackList {
    packs: Vec<Pack>,
    installing: Option<String>,
}

#[tauri::command]
pub async fn get_recognition_packs(state: State<'_, AppState>) -> Result<PackList, String> {
    state.startup_gate.wait_until_ready().await?;
    Ok(PackList {
        packs: language_catalog::packs().await?,
        installing: active_id(),
    })
}

#[tauri::command]
pub async fn install_recognition_pack(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    state.startup_gate.wait_until_ready().await?;
    let _owner = state.recovery.worker.lock().await;
    install_pack(&app, &id).await
}

/// Home's offer names a source language; Settings names the pack.
#[tauri::command]
pub async fn install_source_pack(
    app: AppHandle,
    state: State<'_, AppState>,
    language: String,
) -> Result<(), String> {
    state.startup_gate.wait_until_ready().await?;
    let _owner = state.recovery.worker.lock().await;
    install_pack(&app, &language_catalog::preferred_pack(&language).await?).await
}

#[tauri::command]
pub fn cancel_recognition_pack() -> bool {
    cancel()
}

#[tauri::command]
pub async fn remove_recognition_pack(state: State<'_, AppState>, id: String) -> Result<(), String> {
    state.startup_gate.wait_until_ready().await?;
    let _owner = state.recovery.worker.lock().await;
    remove(
        || {
            state
                .session_lifecycle
                .try_lock_for_maintenance(|| state.is_translation_running())
        },
        crate::core_client::release_ocr_worker,
        || crate::core_client::manage_pack("ocrPackRemove", &id, None),
    )
    .await
}

/// Core refuses to remove a pack its OCR worker retains. When no session is
/// running, ending that worker releases the pack and the removal is retried.
async fn remove<G, F, Fut>(
    idle: impl FnOnce() -> Result<G, &'static str>,
    release_worker: impl FnOnce(),
    run: F,
) -> Result<(), String>
where
    F: Fn() -> Fut,
    Fut: Future<Output = Result<(), String>>,
{
    let _operation = OPERATION.try_lock().map_err(|_| BUSY.to_string())?;
    match run().await {
        Err(error) if error.contains(IN_USE) => {
            let _no_session = idle().map_err(str::to_owned)?;
            release_worker();
            run().await
        }
        other => other,
    }
}

#[cfg(test)]
#[path = "recognition_packs_tests.rs"]
mod tests;
