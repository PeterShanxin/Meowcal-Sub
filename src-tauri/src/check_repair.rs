use crate::{app_state::AppState, core_client, ocr};
use meowcal_core::ocr::Engine;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

#[tauri::command]
pub async fn check_repair(
    app: AppHandle,
    state: State<'_, AppState>,
    allow_download: bool,
) -> Result<Value, String> {
    use crate::overlay::preparation::Preparation;
    let guard = state
        .session_lifecycle
        .control
        .try_lock()
        .map_err(|_| "TRANSLATION_ACTIVE")?;
    if !matches!(*guard, Preparation::Idle | Preparation::Failed { .. })
        || state.is_translation_running()
    {
        return Err("TRANSLATION_ACTIVE".into());
    }
    let config = state.loaded_config().await?;
    let source = config.source_language;
    let engine = ocr::session_engine(config.translation.ocr.engine, &source);
    let require = config.translation.foundry_local.model.is_some();
    let progress_app = app.clone();
    let progress = Arc::new(move |line: String| {
        let _ = progress_app.emit_to("main", "repair-progress", line);
    });
    let recognition = async {
        let recognizer = tauri::async_runtime::spawn_blocking(move || match engine {
            Engine::PpOcrV6 => ocr::CoreOcr::pp_ocr(),
            Engine::Windows => ocr::CoreOcr::with_language(&source),
        })
        .await
        .map_err(|error| error.to_string())?
        .map_err(|error| error.to_string())?;
        recognizer
            .recognize_without_preprocessing(&[0u8; 32 * 32 * 4], 32, 32)
            .await
            .map(|_| ())
            .map_err(|error| error.to_string())
    };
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
    // Repair can start a worker before the user has ever started capture.
    core_client::idle::capture_stopped();
    Ok(report)
}
