use crate::{
    app_state::AppState, core_client, core_program, engine_recovery, language_catalog, ocr,
    recognition_packs,
};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

/// A reader that opened only after another reader was skipped for one of these
/// reasons is a defect to show. A pack that is not installed is an offer.
const FALLBACK_DEFECTS: [&str; 3] = ["packCorrupt", "initFailed", "readerUnavailable"];

fn recognition_report(opened: Result<(String, Option<&'static str>), String>) -> Value {
    match opened {
        Ok((reader, Some(reason))) if FALLBACK_DEFECTS.contains(&reason) => {
            json!({"state":"fallback", "reader":reader, "detail":reason})
        }
        Ok((reader, _)) => json!({"state":"healthy", "reader":reader}),
        Err(detail) if detail == "windowsLanguageMissing" => {
            json!({"state":"needsLanguage", "detail":detail})
        }
        Err(detail) => json!({"state":"failed", "detail":detail}),
    }
}

/// Downloads each pack Core could not restore from a local copy. Only those
/// packs are fetched; the report keeps Core's other findings unchanged.
async fn download_missing_packs(app: &AppHandle, findings: &mut [Value]) {
    for finding in findings
        .iter_mut()
        .filter(|f| f["state"] == "needsDownload")
    {
        let Some(id) = finding["id"].as_str().map(str::to_owned) else {
            continue;
        };
        match recognition_packs::install_pack(app, &id).await {
            Ok(()) => finding["state"] = "restored".into(),
            Err(detail) => {
                finding["state"] = "failed".into();
                finding["detail"] = detail.into();
            }
        }
    }
}

/// Adds each pack's size and languages, so the dialog can name it.
async fn describe_packs(findings: &mut [Value]) {
    let Ok(packs) = language_catalog::packs().await else {
        return;
    };
    for finding in findings {
        if let Some(pack) = packs.iter().find(|p| finding["id"] == p.id.as_str()) {
            finding["size"] = pack.size.into();
            finding["tags"] = json!(pack.tags);
        }
    }
}

/// Makes the app's own Core usable, whether or not this start could use it.
/// Returns whether its files were replaced.
async fn restore_core(app: &AppHandle, progress: core_client::Progress) -> Result<bool, String> {
    let restored = core_program::restore(core_client::program_path(app)?, progress).await?;
    let app = app.clone();
    tokio::task::spawn_blocking(move || {
        engine_recovery::connect_core(&app, &app.state::<AppState>().config)
    })
    .await
    .map_err(|error| format!("CORE_TASK_FAILED: {error}"))??;
    Ok(restored)
}

/// Setup needs a Core that runs before it can offer languages or install anything.
#[tauri::command]
pub async fn wizard_restore_core(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let _owner = state.recovery.worker.lock().await;
    let _maintenance = state
        .session_lifecycle
        .try_lock_for_maintenance(|| state.is_translation_running())
        .map_err(|reason| format!("CORE_INSTALL_BUSY: {reason}"))?;
    state.startup_gate.wait_until_ready().await?;
    let window = app.clone();
    let progress = Arc::new(move |line: String| {
        let _ = window.emit_to("foundry-wizard", "repair-progress", line);
    });
    restore_core(&app, progress).await.map(drop)
}

#[tauri::command]
pub async fn check_repair(
    app: AppHandle,
    state: State<'_, AppState>,
    allow_download: bool,
) -> Result<Value, String> {
    let _owner = state.recovery.worker.lock().await;
    let _maintenance = state
        .session_lifecycle
        .try_lock_for_maintenance(|| state.is_translation_running())?;
    let config = state.loaded_config().await?;
    let source = &config.source_language;
    let require = config.translation.local_engine.model.is_some();
    let progress_app = app.clone();
    let progress = Arc::new(move |line: String| {
        let _ = progress_app.emit_to("main", "repair-progress", line);
    });
    // Keep the idle interval from starting while the checks run.
    let _activity = core_client::idle::activity();
    // Core replaces a damaged pack under an exclusive lease, which the OCR
    // worker's retained recognizer would block. Core's repair runs first and
    // alone; the reader check then starts from whatever it left installed.
    let _ = tokio::task::spawn_blocking(core_client::release_ocr_worker).await;
    let restored = restore_core(&app, progress.clone()).await?;
    let check = core_client::check_repair(require, allow_download, progress);
    let result = if state.recovery.active() {
        let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
        let engine = config.translation.local_engine.clone();
        let saved = engine.clone();
        let roots =
            tokio::task::spawn_blocking(move || engine_recovery::install_roots(&engine, &cache))
                .await
                .map_err(|e| e.to_string())?;
        let healthy = |report: &Value| {
            matches!(
                report["translation"]["state"].as_str(),
                Some("healthy" | "restored")
            )
        };
        engine_recovery::with_storage_if(roots, healthy, async {
            let report = check.await?;
            if healthy(&report) {
                engine_recovery::folder::save_status(
                    &state,
                    saved,
                    core_client::status().await?,
                    false,
                    |cfg| crate::config_save::save_config(&app, cfg),
                )
                .await?;
            }
            Ok(report)
        })
        .await
    } else {
        check.await
    };
    let mut report = match result {
        Ok(report) => {
            let _ = app.emit_to("main", "repair-progress", "Repair: coreDone");
            report
        }
        Err(detail) => json!({
            "translation":{"state":"failed", "detail":detail},
            "acceleration":{"state":"unchecked"}
        }),
    };
    if restored && report["translation"]["state"] == "healthy" {
        report["translation"]["state"] = "restored".into();
    }
    let mut packs = report["recognitionPacks"]
        .as_array()
        .cloned()
        .unwrap_or_default();
    if allow_download {
        download_missing_packs(&app, &mut packs).await;
    }
    describe_packs(&mut packs).await;
    report["recognitionPacks"] = Value::Array(packs);
    let opened = async {
        let source = language_catalog::get()
            .await?
            .resolve(source)
            .ok_or("OCR_LANGUAGE_UNAVAILABLE")?;
        let recognizer = ocr::ReaderPlan::for_language(&config.translation, source)
            .open()
            .await?;
        recognizer
            .client
            .recognize_without_preprocessing(&[0u8; 32 * 32 * 4], 32, 32)
            .await
            .map_err(|error| error.to_string())?;
        let status = crate::sync_utils::lock_or_recover(&recognizer.status).clone();
        Ok((status.reader, status.reason))
    }
    .await;
    let _ = app.emit_to("main", "repair-progress", "Repair: ocrDone");
    report["recognition"] = recognition_report(opened.map_err(|e: String| e));
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_fallback_from_a_broken_pack_is_not_reported_as_healthy() {
        let broken = recognition_report(Ok(("embedded".into(), Some("packCorrupt"))));
        assert_eq!(broken["state"], "fallback");
        assert_eq!(broken["detail"], "packCorrupt");
        assert_eq!(broken["reader"], "embedded");
    }

    #[test]
    fn a_pack_that_is_simply_not_installed_is_not_a_defect() {
        for reason in [Some("packMissing"), None] {
            let report = recognition_report(Ok(("windows:ko".into(), reason)));
            assert_eq!(report["state"], "healthy");
        }
    }

    #[test]
    fn a_missing_windows_language_keeps_its_install_offer() {
        let report = recognition_report(Err("windowsLanguageMissing".into()));
        assert_eq!(report["state"], "needsLanguage");
        assert_eq!(
            recognition_report(Err("initFailed".into()))["state"],
            "failed"
        );
    }
}
