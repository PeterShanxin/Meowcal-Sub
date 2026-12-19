use super::*;

/// What every subtitle area of one session shares.
#[derive(Clone)]
pub struct TranslatorSession {
    pub app: AppHandle,
    pub manager: Arc<TranslationManager>,
    pub clock: Arc<PipelineClock>,
    pub session_id: u64,
    pub source_language: String,
    pub target_language: String,
    pub interval: Duration,
    /// Core translates one line at a time. Areas take turns in arrival order.
    pub turn: Arc<tokio::sync::Mutex<()>>,
    pub shown: crate::capture_scan::Shown,
}

impl std::ops::Deref for Translator {
    type Target = TranslatorSession;
    fn deref(&self) -> &TranslatorSession {
        &self.session
    }
}
