use crate::{app_state::AppState, core_client, ocr};
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub async fn check_repair(
    app: AppHandle,
    state: State<'_, AppState>,
    allow_download: bool,
) -> Result<Value, String> {
    let _maintenance = state
        .session_lifecycle
        .try_lock_for_maintenance(|| state.is_translation_running())?;
    let config = state.loaded_config().await?;
    let source = config.source_language;
    let require = config.translation.local_engine.model.is_some();
    let progress_app = app.clone();
    let progress = Arc::new(move |line: String| {
        let _ = progress_app.emit_to("main", "repair-progress", line);
    });
    let recognition = async {
        let source = crate::language_catalog::get()
            .await?
            .resolve(&source)
            .ok_or("OCR_LANGUAGE_UNAVAILABLE")?;
        let reader = ocr::SessionReader::for_language(config.translation.ocr.engine, source)?;
        let recognizer = tauri::async_runtime::spawn_blocking(move || reader.open())
            .await
            .map_err(|error| error.to_string())?
            .map_err(|error| error.to_string())?;
        recognizer
            .recognize_without_preprocessing(&[0u8; 32 * 32 * 4], 32, 32)
            .await
            .map(|_| ())
            .map_err(|error| error.to_string())
    };
    // Keep the idle interval from starting while the recognition check runs.
    let _activity = core_client::idle::activity();
    let (translation, recognition) = tokio::join!(
        async {
            let result = core_client::check_repair(require, allow_download, progress).await;
            if result.is_ok() {
                let _ = app.emit_to("main", "repair-progress", "Repair: coreDone");
            }
            result
        },
        async {
            let result = recognition.await;
            let _ = app.emit_to("main", "repair-progress", "Repair: ocrDone");
            result
        }
    );
    let mut report = translation.unwrap_or_else(|detail| {
        json!({
            "translation":{"state":"failed", "detail":detail},
            "acceleration":{"state":"unchecked"}
        })
    });
    report["recognition"] = match recognition {
        Ok(()) => json!({"state":"healthy"}),
        Err(detail) if detail.contains("OCR_LANGUAGE_UNAVAILABLE") => {
            json!({"state":"needsLanguage", "detail":detail})
        }
        Err(detail) => json!({"state":"failed", "detail":detail}),
    };
    Ok(report)
}
