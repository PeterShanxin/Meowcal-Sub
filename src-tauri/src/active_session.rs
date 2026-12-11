//! Start-time settings for the running capture and its public overlay snapshot.
use crate::config::AppConfig;
use meowcal_core::ocr::Engine;
use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StartedSession {
    pub session_id: u64,
    pub request_id: Option<String>,
    pub source_language: String,
    pub target_language: String,
    pub ocr_engine: Engine,
    pub recognition: crate::ocr::ReaderStatus,
}

pub struct ActiveSession {
    pub session_id: u64,
    request_id: Option<String>,
    config: Box<AppConfig>,
    recognition: std::sync::Arc<std::sync::Mutex<crate::ocr::ReaderStatus>>,
}

impl ActiveSession {
    pub fn new(
        session_id: u64,
        request_id: Option<String>,
        config: AppConfig,
        recognition: std::sync::Arc<std::sync::Mutex<crate::ocr::ReaderStatus>>,
    ) -> Self {
        Self {
            session_id,
            request_id,
            config: Box::new(config),
            recognition,
        }
    }

    pub fn info(&self) -> StartedSession {
        StartedSession {
            session_id: self.session_id,
            request_id: self.request_id.clone(),
            source_language: self.config.source_language.clone(),
            target_language: self.config.target_language.clone(),
            ocr_engine: self.config.translation.ocr.engine,
            recognition: crate::sync_utils::lock_or_recover(&self.recognition).clone(),
        }
    }

    pub fn with_languages(&self, source_language: String, target_language: String) -> AppConfig {
        AppConfig {
            source_language,
            target_language,
            ..(*self.config).clone()
        }
    }
}

#[tauri::command]
pub async fn get_active_reader(
    state: tauri::State<'_, crate::app_state::AppState>,
) -> Result<Option<StartedSession>, String> {
    state.startup_gate.wait_until_ready().await?;
    let pending = state.session_lifecycle.control.lock().await;
    match &*pending {
        crate::overlay::preparation::Preparation::Running(session)
            if state.is_translation_running()
                && state.pipeline_clock.is_session_current(session.session_id) =>
        {
            Ok(Some(session.info()))
        }
        _ => Ok(None),
    }
}
