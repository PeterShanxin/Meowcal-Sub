use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

pub const SUBTITLE_AREA: &str = "ocrSubtitleArea";
pub const API_VERSION: u32 = 1;
pub const CORE_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const MAX_FRAME_BYTES: usize = 256 * 1024;
pub const INSTALL_ACTIVITY_CAPABILITY: &str = "installTransferActivity";
const INSTALL_TRANSFER_PREFIX: &str = "CORE_INSTALL_BYTES: ";

pub(crate) fn install_transferred(bytes: usize) -> String {
    format!("{INSTALL_TRANSFER_PREFIX}{bytes}")
}

/// Installer liveness is based on written bytes, not retries or UI estimates.
pub fn has_install_transfer(message: &str) -> bool {
    message
        .strip_prefix(INSTALL_TRANSFER_PREFIX)
        .and_then(|bytes| bytes.parse::<usize>().ok())
        .is_some_and(|bytes| bytes != 0)
}

/// Optional per-frame routing for the embedded reader. Never required by API 1.
// A pre-switch client must not request acceleration automatically.
pub const DIRECTX_DETECTOR: &str = "ocrLayoutDirectXOptIn";
pub const FOUR_AREA_FRAME: (u32, u32) = (1024, 150);

/// Physical crops from the two-area playback checks. The caller must also
/// check the complete active layout. Never scale the selection to qualify.
pub fn directx_pair(a: (u32, u32), b: (u32, u32)) -> bool {
    matches!(
        (a, b),
        ((960, 120 | 160), (1152, 150)) | ((1152, 150), (960, 120 | 160))
    )
}

pub fn directx_frame(width: u32, height: u32) -> bool {
    matches!(
        (width, height),
        FOUR_AREA_FRAME | (960, 120 | 160) | (1152, 150)
    )
}

pub const READY_BUDGET: std::time::Duration = std::time::Duration::from_secs(110);
pub const CAPABILITIES: &[&str] = &[
    "status",
    "install",
    "ready",
    "complete",
    "shutdown",
    "ocrLanguages",
    "ocrInitialize",
    "ocrRecognizeBgra",
];

/// Additive capabilities are advertised without changing API 1's required base.
pub fn capabilities() -> Vec<&'static str> {
    CAPABILITIES
        .iter()
        .copied()
        .chain([
            crate::inference_health::CAPABILITY,
            "automaticProfile",
            INSTALL_ACTIVITY_CAPABILITY,
            "checkRepair",
            crate::language_catalog::CAPABILITY,
        ])
        .chain(cfg!(feature = "ppocr").then_some(crate::ocr::PP_OCR_CAPABILITY))
        .chain(cfg!(feature = "ppocr").then_some("ocrRecognizerPacks"))
        .chain(cfg!(all(feature = "ppocr", target_arch = "x86_64")).then_some(SUBTITLE_AREA))
        .collect()
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub id: u64,
    pub api: u32,
    pub method: String,
    pub params: serde_json::Map<String, Value>,
    #[serde(default, rename = "payloadBytes")]
    pub payload_bytes: u64,
    #[serde(skip)]
    pub payload: Vec<u8>,
}

#[derive(Debug, Serialize)]
pub struct Error {
    pub code: String,
    pub message: String,
}

impl Error {
    pub fn new(code: &str, message: &str) -> Self {
        Self {
            code: code.into(),
            message: message.into(),
        }
    }
}

impl From<String> for Error {
    fn from(message: String) -> Self {
        // Domain errors contain paths and infrastructure diagnostics, never request text.
        let prefix = message.split(':').next().unwrap_or_default();
        let code = if !prefix.is_empty()
            && prefix
                .bytes()
                .all(|byte| byte.is_ascii_uppercase() || byte == b'_')
        {
            prefix
        } else {
            "ENGINE_ERROR"
        };
        Self::new(code, &message)
    }
}

pub fn decode(bytes: &[u8]) -> Result<Request, Error> {
    if bytes.len() > MAX_FRAME_BYTES {
        return Err(Error::new(
            "FRAME_TOO_LARGE",
            "Request exceeds the frame limit",
        ));
    }
    let request: Request = serde_json::from_slice(bytes)
        .map_err(|_| Error::new("INVALID_REQUEST", "Expected a Core request object"))?;
    if request.api != API_VERSION {
        return Err(Error::new("API_MISMATCH", "Unsupported Core API version"));
    }
    Ok(request)
}

pub fn response(id: u64, result: Result<Value, Error>) -> Value {
    match result {
        Ok(result) => json!({"id": id, "result": result}),
        Err(error) => json!({"id": id, "error": error}),
    }
}
