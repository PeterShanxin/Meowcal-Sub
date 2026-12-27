//! The Home button authorizes only the components included in its quote.
use super::*;
use std::sync::atomic::{AtomicBool, Ordering};

#[tauri::command]
pub fn cancel_engine_repair(state: State<'_, AppState>) {
    state.recovery.stop();
}

#[tauri::command]
pub async fn repair_engine_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    expected_bytes: Option<u64>,
) -> Result<(), String> {
    let recovery = &state.recovery;
    let _worker = recovery.worker.lock().await;
    let current = lock_or_recover(&recovery.view).clone();
    let approved = match current {
        Some(View::Failed { .. }) if expected_bytes.is_none() => {
            recovery.searching(None);
            return Ok(());
        }
        Some(View::Waiting(quote)) if Some(quote.repair_bytes) == expected_bytes => quote,
        _ => return Err("ENGINE_FOLDER_CHANGED".into()),
    };
    let mut cancel = recovery.cancel.subscribe();
    let _ = app.emit_to("main", "engine-repair-progress", "registered");
    let quote = match check(&app, &state, &mut cancel).await {
        Ok(Some(quote)) => quote,
        Ok(None) => return Ok(()),
        Err(error) => {
            if error == "ENGINE_REPAIR_CANCELLED" {
                *lock_or_recover(&recovery.view) = Some(View::Waiting(approved));
            }
            return Err(error);
        }
    };
    if !same_plan(&quote, &approved) {
        return Err("ENGINE_FOLDER_CHANGED".into());
    }
    let result = install(app, &state, quote, cancel).await;
    match result.as_ref().err().map(String::as_str) {
        Some("ENGINE_FOLDER_CHANGED") => recovery.searching(None),
        Some("ENGINE_FOLDER_SAVE") => recovery.fail("ENGINE_FOLDER_SAVE"),
        _ => {}
    }
    result
}

pub(super) fn same_plan(view: &Quote, approved: &Quote) -> bool {
    view.roots.0 == approved.roots.0 && view.repair_downloads == approved.repair_downloads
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

async fn install(
    app: AppHandle,
    state: &AppState,
    view: Quote,
    mut cancel: watch::Receiver<()>,
) -> Result<(), String> {
    let _maintenance = reserve(state).await?;
    let saved = state.loaded_config().await?.translation.local_engine;
    let main = app.clone();
    let progress = Arc::new(move |line: String| {
        let _ = main.emit_to("main", "engine-repair-progress", line);
    });
    let downloads = view.repair_downloads;
    super::super::with_storage(view.roots, async {
        let run = async {
            let status = if view.repair_bytes == 0 {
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
            folder::save_status(state, saved, status, false, |cfg| {
                config_save::save_config(&app, cfg)
            })
            .await
        };
        tokio::select! {
            biased;
            _ = cancel.changed() => Err("ENGINE_REPAIR_CANCELLED".into()),
            result = run => result,
        }
    })
    .await
}
