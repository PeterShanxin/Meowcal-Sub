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
}

pub struct ActiveSession {
    pub session_id: u64,
    request_id: Option<String>,
    config: Box<AppConfig>,
}

impl ActiveSession {
    pub fn new(session_id: u64, request_id: Option<String>, config: AppConfig) -> Self {
        Self {
            session_id,
            request_id,
            config: Box::new(config),
        }
    }

    pub fn info(&self) -> StartedSession {
        StartedSession {
            session_id: self.session_id,
            request_id: self.request_id.clone(),
            source_language: self.config.source_language.clone(),
            target_language: self.config.target_language.clone(),
            ocr_engine: self.config.translation.ocr.engine,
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
