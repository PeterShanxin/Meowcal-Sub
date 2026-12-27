//! The Home button authorizes only the components included in its quote.
use super::*;
use std::sync::atomic::{AtomicBool, Ordering};

#[tauri::command]
pub fn cancel_engine_repair(state: State<'_, AppState>) {
    if let Some(cancel) = lock_or_recover(&state.recovery.cancel).take() {
        let _ = cancel.send(());
    }
}

#[tauri::command]
pub async fn repair_engine_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    expected_bytes: u64,
) -> Result<(), String> {
    let recovery = &state.recovery;
    let (send, mut cancel) = oneshot::channel();
    {
        let mut slot = lock_or_recover(&recovery.cancel);
        if slot.is_some() {
            return Err("CORE_INSTALL_BUSY".into());
        }
        *slot = Some(send);
    }
    // Cancel can reach the synchronous command before this async command is polled.
    let _ = app.emit_to("main", "engine-repair-progress", "registered");
    let _clear = scopeguard::guard((), |_| {
        lock_or_recover(&recovery.cancel).take();
    });
    let _worker = tokio::select! {
        biased;
        _ = &mut cancel => return Err("ENGINE_REPAIR_CANCELLED".into()),
        lock = recovery.worker.lock() => lock,
    };
    let quote = || {
        lock_or_recover(&recovery.view)
            .clone()
            .filter(|v| v.repair_bytes == Some(expected_bytes))
            .ok_or("ENGINE_FOLDER_CHANGED")
    };
    let approved = quote()?;
    check(&app, &state, &mut cancel, true).await?;
    if !recovery.active() {
        return Ok(());
    }
    let view = quote()?;
    if view.repair_downloads != approved.repair_downloads {
        return Err("ENGINE_FOLDER_CHANGED".into());
    }
    let _maintenance = state
        .session_lifecycle
        .try_lock_for_maintenance(|| state.is_translation_running())?;
    let saved = state.loaded_config().await?.translation.local_engine;
    let progress_app = app.clone();
    let progress = Arc::new(move |line: String| {
        let _ = progress_app.emit_to("main", "engine-repair-progress", line);
    });
    let result = install(&state, saved, view, progress, cancel, |cfg| {
        config_save::save_config(&app, cfg)
    })
    .await;
    if result.is_err() {
        recovery.retry();
        if matches!(&result, Err(e) if e == "ENGINE_FOLDER_CHANGED") {
            let mut view = lock_or_recover(&recovery.view);
            if let Some(view) = view.as_mut() {
                view.searching = true;
                view.repair_bytes = None;
            }
        }
    }
    result
}

fn permitted(downloads: &Value, line: &str) -> bool {
    let key = match line {
        "Downloading Tencent HY-MT (about 1.1 GB)..." => "modelBytes",
        "Downloading the translation runtime..." => "runtimeBytes",
        "Downloading the optional Snapdragon translation runtime..." => "accelerationBytes",
        _ => return true,
    };
    downloads[key].as_u64().is_some_and(|bytes| bytes > 0)
}

pub(super) async fn install(
    state: &AppState,
    saved: LocalEngineConfig,
    view: View,
    progress: core_client::Progress,
    mut cancel: oneshot::Receiver<()>,
    persist: impl FnOnce(&crate::config::AppConfig) -> Result<(), String>,
) -> Result<(), String> {
    let downloads = view.repair_downloads.ok_or("ENGINE_FOLDER_CHANGED")?;
    super::super::with_storage(view.sources.roots(), async {
        let run = async {
            let status = if view.repair_bytes == Some(0) {
                // checkRepair also knows how to restore a bundled archive offline.
                let report = core_client::check_repair(true, false, progress).await?;
                match report["translation"]["state"].as_str() {
                    Some("healthy" | "restored") => core_client::status().await?,
                    Some("needsDownload") => return Err("ENGINE_FOLDER_CHANGED".into()),
                    _ => return Err("ENGINE_INSTALL_INCOMPLETE".into()),
                }
            } else {
                let changed = Arc::new(AtomicBool::new(false));
                let stop = changed.clone();
                let guarded = Arc::new(move |line: String| {
                    if permitted(&downloads, &line) {
                        progress(line);
                    } else {
                        stop.store(true, Ordering::Release);
                        core_client::cancel_install();
                    }
                });
                let result = core_client::install(guarded).await;
                if changed.load(Ordering::Acquire) {
                    return Err("ENGINE_FOLDER_CHANGED".into());
                }
                result?
            };
            if !status.installed {
                return Err("ENGINE_INSTALL_INCOMPLETE".into());
            }
            folder::save_status(state, saved, status, false, persist).await
        };
        tokio::select! {
            biased;
            _ = &mut cancel => Err("ENGINE_REPAIR_CANCELLED".into()),
            result = run => result,
        }
    })
    .await
}
