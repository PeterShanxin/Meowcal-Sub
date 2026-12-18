//! Recognition of one captured frame, with the session's reader recovery.

use crate::capture::CaptureResult;
use crate::capture_target::CaptureSelection;
use crate::ocr::{OcrResult, ReadingSession, RecognitionMode};
use crate::pipeline_session::PipelineToken;
use crate::session_lifecycle::until_stopped;
use std::time::{Instant, SystemTime};
use tauri::{AppHandle, Emitter};
use tokio::sync::watch;
use tracing::warn;

pub(crate) enum Read {
    Text(OcrResult),
    /// An evaluation run left this frame out.
    #[cfg_attr(not(feature = "ocr-reader-eval"), allow(dead_code))]
    Skipped,
    /// The reader failed and the session moved to its next reader.
    Recovered,
    Failed,
    Stopped,
}

pub(crate) struct Reader {
    app: AppHandle,
    ocr: ReadingSession,
    mode: RecognitionMode,
    scale_factor: f64,
    session_id: u64,
    source_language: String,
}

impl Reader {
    pub(crate) fn new(
        app: AppHandle,
        mut ocr: ReadingSession,
        mode: RecognitionMode,
        selection: &CaptureSelection,
        session_id: u64,
        source_language: String,
    ) -> Self {
        let scale_factor = selection.monitor.scale_factor;
        ocr.client = ocr.client.for_capture_scale(scale_factor);
        Self {
            app,
            ocr,
            mode,
            scale_factor,
            session_id,
            source_language,
        }
    }

    pub(crate) fn session(&self) -> &ReadingSession {
        &self.ocr
    }

    pub(crate) async fn read(
        &mut self,
        frame: &CaptureResult,
        token: PipelineToken,
        captured_at: SystemTime,
        capture_started: Instant,
        stop: &mut watch::Receiver<bool>,
    ) -> Read {
        #[cfg(feature = "ocr-reader-eval")]
        if std::env::var_os("MEOWCAL_EVAL_TRACE").is_some() && !crate::reader_eval::visible(frame) {
            crate::reader_eval::read(
                token.capture_id,
                captured_at,
                capture_started.elapsed(),
                None,
                frame,
            );
            return Read::Skipped;
        }
        #[cfg(not(feature = "ocr-reader-eval"))]
        let _ = (captured_at, capture_started);
        let Some(result) = until_stopped(
            crate::diagnostic_artifacts::capture(
                self.session_id,
                token.capture_id,
                frame,
                self.mode
                    .recognize(&self.ocr.client, &frame.data, frame.width, frame.height),
            ),
            stop,
        )
        .await
        else {
            return Read::Stopped;
        };
        match result {
            Ok(result) => {
                #[cfg(feature = "ocr-reader-eval")]
                crate::reader_eval::read(
                    token.capture_id,
                    captured_at,
                    capture_started.elapsed(),
                    Some(&result.text),
                    frame,
                );
                Read::Text(result)
            }
            Err((error, what)) => {
                warn!("⚠️ {}: {}", what, error);
                self.failed(&error).await
            }
        }
    }

    /// Move the session to its next reader after a recognition failure.
    pub(crate) async fn failed(&mut self, error: &crate::ocr::OcrError) -> Read {
        match self.ocr.recover(error, self.scale_factor).await {
            Some(reader) => {
                crate::runtime_diagnostics::reader_changed(self.session_id, &reader.observation());
                let _ = self.app.emit(
                    "session-reader-changed",
                    serde_json::json!({"sessionId": self.session_id,
                        "sourceLanguage": self.source_language, "recognition": reader}),
                );
                Read::Recovered
            }
            None => Read::Failed,
        }
    }
}
