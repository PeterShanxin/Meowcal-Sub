use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Deserialize)]
pub(super) struct HelloResult {
    pub version: String,
    pub api: u32,
    pub capabilities: Vec<String>,
}

#[derive(Deserialize)]
pub(super) struct OcrLanguagesResult {
    pub languages: Vec<String>,
}

impl HelloResult {
    pub(super) fn configure(&self, process: &mut super::Transport) {
        let supports = |name: &str| self.capabilities.iter().any(|c| c == name);
        process.subtitle_areas = supports(meowcal_core::protocol::SUBTITLE_AREA);
        process.directx_detector = supports(meowcal_core::protocol::DIRECTX_DETECTOR);
        process.automatic_profile = supports("automaticProfile");
        process.install_activity = supports(meowcal_core::protocol::INSTALL_ACTIVITY_CAPABILITY);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct OcrInitializeResult {
    pub resolved_language: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreInstallPaths {
    pub root: PathBuf,
    pub runtime_dir: PathBuf,
    pub runtime_archive: PathBuf,
    pub executable: PathBuf,
    pub model_dir: PathBuf,
    pub model: PathBuf,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreDownloads {
    pub acceleration_bytes: Option<u64>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CoreStatus {
    pub installed: bool,
    pub ready: bool,
    #[serde(default)]
    pub cpu_locked: bool,
    /// `cpu`, `gpu`, or `npu` while Core owns a running translation engine.
    #[serde(default)]
    pub acceleration: Option<String>,
    pub model: String,
    pub version: String,
    pub storage_root: PathBuf,
    pub managed_config: Option<crate::config::ManagedLocalRuntimeConfig>,
    pub install_paths: Option<CoreInstallPaths>,
    pub downloads: Option<CoreDownloads>,
}

#[derive(Debug)]
pub enum StatusPoll {
    Status(Box<CoreStatus>),
    Busy,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrRecognizeParams {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle_area: Option<u64>,
    pub engine: meowcal_core::ocr::Engine,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recognizer: Option<String>,
    pub language: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_threads: Option<u8>,
    pub width: u32,
    pub height: u32,
    pub stride: u32,
    pub timeout_ms: u64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrRecognizeResult {
    pub text: String,
    pub lines: Vec<String>,
    pub boxes: Vec<crate::ocr::LineBox>,
    pub frame_width: f32,
    #[serde(default)]
    pub line_confidence: Option<Vec<Option<meowcal_core::ocr::LineConfidence>>>,
}

pub(super) struct Request {
    pub params: serde_json::Value,
    pub payload: Vec<u8>,
    pub cue_deadline: Option<CueDeadline>,
    // Keep this local until the receiving Core has completed hello.
    pub directx_layout: bool,
}

/// A completion's cue deadline and the timeout it was configured with, kept
/// together so queue time can shorten the timeout sent to Core.
#[derive(Debug, Clone, Copy)]
pub(super) struct CueDeadline {
    pub at: std::time::Instant,
    pub timeout_ms: u64,
}

impl From<serde_json::Value> for Request {
    fn from(params: serde_json::Value) -> Self {
        Self {
            params,
            payload: Vec::new(),
            cue_deadline: None,
            directx_layout: false,
        }
    }
}

impl Request {
    pub(super) fn completion(
        request: serde_json::Value,
        timeout_ms: u64,
        deadline: Option<std::time::Instant>,
    ) -> Self {
        Self {
            cue_deadline: deadline.map(|at| CueDeadline { at, timeout_ms }),
            ..serde_json::json!({"request": request, "timeoutMs": timeout_ms}).into()
        }
    }

    pub(super) fn apply_cue_deadline(&mut self, now: std::time::Instant) -> Result<(), String> {
        if let Some(deadline) = self.cue_deadline {
            let remaining = deadline.at.saturating_duration_since(now);
            if remaining.is_zero() {
                return Err(super::CUE_TIMEOUT.to_owned());
            }
            let remaining_ms = remaining.as_micros().div_ceil(1000).max(1) as u64;
            self.params["timeoutMs"] = deadline.timeout_ms.min(remaining_ms).into();
        }
        Ok(())
    }

    pub(super) fn ocr(params: OcrRecognizeParams, payload: Vec<u8>) -> Result<Self, String> {
        let expected = (params.stride as usize).checked_mul(params.height as usize);
        if params.width == 0
            || params.height == 0
            || params.width > 4096
            || params.height > 4096
            || params.stride != params.width * 4
            || !(1..=30_000).contains(&params.timeout_ms)
            || payload.len() > meowcal_core::ocr::MAX_FRAME_BYTES
            || expected != Some(payload.len())
        {
            return Err("CORE_OCR_FRAME_INVALID".to_string());
        }
        Ok(Self {
            params: serde_json::json!(params),
            payload,
            cue_deadline: None,
            directx_layout: false,
        })
    }
}
