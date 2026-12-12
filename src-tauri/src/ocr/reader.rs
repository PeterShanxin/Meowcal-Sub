use super::{CoreOcr, OcrError};
use crate::config::TranslationConfig;
use crate::language_catalog::{Language, Reader};
use crate::runtime_diagnostics::{ChoiceOrigin, RecognitionProfile};
use meowcal_core::ocr::Engine;
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ReaderChoice {
    #[default]
    Unknown,
    Default,
    Automatic,
    Compatibility,
    Custom,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Profile {
    Automatic,
    Compatibility,
    Custom,
}

/// Each picker receives the same eligibility list used by the native session.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ReaderMode {
    Automatic,
    Windows,
    PpOcrV6,
    LegacyPpOcrV6,
}

impl ReaderMode {
    pub(crate) fn for_reader(reader: &Reader, tag: &str, windows_only: bool) -> &'static [Self] {
        use ReaderMode::*;
        match reader {
            Reader::Embedded => &[Automatic, PpOcrV6, LegacyPpOcrV6],
            // Before pack support, a custom CPU-only PP-OCR configuration read
            // Korean using Windows. Keep that explicit legacy choice on upgrade.
            Reader::Pack { .. } if tag == "ko" => &[Automatic],
            Reader::Windows { .. } if tag == "ko" => &[Automatic, Windows, LegacyPpOcrV6],
            // Other packs read languages that had no reader before #486, so an older
            // configuration gains them without changing any reader it already used.
            Reader::Pack { .. } => &[Automatic, LegacyPpOcrV6],
            // These shipping Windows options failed the x64 overlay gate (#481).
            Reader::Windows { .. } if matches!(tag, "en" | "zh-Hans") => &[Windows],
            Reader::Windows { .. } if windows_only => &[Automatic, Windows, LegacyPpOcrV6],
            Reader::Windows { .. } => &[Automatic, Windows],
        }
    }
}

impl ReaderChoice {
    fn profile(self, config: &TranslationConfig) -> Profile {
        match self {
            Self::Custom => Profile::Custom,
            // Compatibility promises CPU translation; with CPU-only turned
            // off the choice is a custom one that still reads with Windows OCR.
            Self::Compatibility if config.local_engine.cpu_only => Profile::Compatibility,
            Self::Compatibility => Profile::Custom,
            Self::Automatic | Self::Default => Profile::Automatic,
            Self::Unknown => match (config.ocr.engine, config.local_engine.cpu_only) {
                (Engine::PpOcrV6, false) => Profile::Automatic,
                (Engine::Windows, true) => Profile::Compatibility,
                _ => Profile::Custom,
            },
        }
    }

    fn origin(self) -> &'static str {
        match self {
            Self::Unknown => "unknown",
            Self::Default => "default",
            _ => "user",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReaderStatus {
    profile: Profile,
    choice_origin: &'static str,
    pub reader: String,
    pub reason: Option<&'static str>,
    /// The reader the plan tried first. Only Runtime Diagnostics reads it.
    #[serde(skip)]
    requested: String,
}

impl ReaderStatus {
    pub(crate) fn observation(&self) -> crate::runtime_diagnostics::ReaderObservation {
        use crate::runtime_diagnostics::ReaderObservation;
        ReaderObservation {
            profile: match self.profile {
                Profile::Automatic => RecognitionProfile::Automatic,
                Profile::Compatibility => RecognitionProfile::Compatibility,
                Profile::Custom => RecognitionProfile::Custom,
            },
            origin: match self.choice_origin {
                "user" => ChoiceOrigin::User,
                "default" => ChoiceOrigin::Default,
                _ => ChoiceOrigin::Unknown,
            },
            requested: self.requested.clone(),
            actual: self.reader.clone(),
            reason: self.reason,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum SessionReader<'a> {
    Embedded,
    Windows(&'a str),
    Pack(&'a str),
    #[cfg(feature = "ocr-reader-eval")]
    Evaluation,
}

impl SessionReader<'_> {
    fn id(self) -> String {
        match self {
            Self::Embedded => "embedded".into(),
            Self::Windows(tag) => format!("windows:{tag}"),
            Self::Pack(id) => format!("pack:{id}"),
            #[cfg(feature = "ocr-reader-eval")]
            Self::Evaluation => "evaluation".into(),
        }
    }

    fn open(self) -> Result<CoreOcr, OcrError> {
        match self {
            Self::Embedded => CoreOcr::pp_ocr(),
            Self::Windows(tag) => CoreOcr::with_windows_tag(tag),
            Self::Pack(id) => CoreOcr::pp_reader(Some(id)),
            #[cfg(feature = "ocr-reader-eval")]
            Self::Evaluation => crate::reader_eval::open(),
        }
    }
}

fn reader_failure(error: &OcrError) -> Option<&'static str> {
    let detail = match error {
        OcrError::InitError(detail)
        | OcrError::LanguageNotSupported(detail)
        | OcrError::RecognitionError(detail) => detail,
        _ => return None,
    };
    Some(match detail.split(':').next()? {
        "CORE_OCR_LANGUAGE_UNAVAILABLE" => "windowsLanguageMissing",
        "CORE_OCR_PACK_NOT_INSTALLED" => "packMissing",
        "CORE_OCR_PACK_DAMAGED" | "CORE_OCR_PACK_CLASS_MISMATCH" => "packCorrupt",
        "CORE_OCR_PACK_UNKNOWN" | "CORE_OCR_UNSUPPORTED_PLATFORM" => "readerUnavailable",
        "CORE_OCR_INIT_FAILED" => "initFailed",
        _ => return None,
    })
}

pub(crate) struct ReaderPlan<'a> {
    candidates: std::collections::VecDeque<SessionReader<'a>>,
    requested: String,
    profile: Profile,
    choice: ReaderChoice,
}

impl<'a> ReaderPlan<'a> {
    pub fn for_language(config: &TranslationConfig, language: &'a Language) -> Self {
        let choice = config.ocr.choice;
        let profile = choice.profile(config);
        let mode = match profile {
            Profile::Automatic => ReaderMode::Automatic,
            Profile::Compatibility => ReaderMode::Windows,
            Profile::Custom if config.ocr.engine == Engine::Windows => ReaderMode::Windows,
            Profile::Custom if choice == ReaderChoice::Unknown => ReaderMode::LegacyPpOcrV6,
            Profile::Custom => ReaderMode::PpOcrV6,
        };
        let candidates: std::collections::VecDeque<_> = language
            .readers
            .iter()
            .filter(|r| r.modes.contains(&mode))
            .map(|r| match &r.reader {
                Reader::Embedded => SessionReader::Embedded,
                Reader::Pack { id, .. } => SessionReader::Pack(id),
                Reader::Windows { tag } => SessionReader::Windows(tag),
            })
            .collect();
        Self {
            requested: candidates.front().map(|r| r.id()).unwrap_or_default(),
            candidates,
            profile,
            choice,
        }
    }

    #[cfg(feature = "ocr-reader-eval")]
    pub fn evaluation() -> Self {
        Self {
            candidates: [SessionReader::Evaluation].into(),
            requested: SessionReader::Evaluation.id(),
            profile: Profile::Custom,
            choice: ReaderChoice::Unknown,
        }
    }

    // Core checks the installed files and the exact Windows tag at open time.
    // A catalog snapshot from before a download or removal cannot authorize a reader.
    fn try_open<T>(
        &mut self,
        mut reason: Option<&'static str>,
        mut open: impl FnMut(SessionReader<'a>) -> Result<T, &'static str>,
    ) -> Result<(T, ReaderStatus), &'static str> {
        while let Some(reader) = self.candidates.pop_front() {
            match open(reader) {
                Ok(value) => {
                    return Ok((
                        value,
                        ReaderStatus {
                            reader: reader.id(),
                            reason,
                            profile: self.profile,
                            choice_origin: self.choice.origin(),
                            requested: self.requested.clone(),
                        },
                    ))
                }
                Err(code) if self.profile != Profile::Automatic => return Err(code),
                Err(code) => {
                    reason.get_or_insert(code);
                }
            }
        }
        Err(reason.unwrap_or("readerUnavailable"))
    }
}

pub(crate) struct ReadingSession {
    pub client: CoreOcr,
    pub status: std::sync::Arc<std::sync::Mutex<ReaderStatus>>,
    remaining: ReaderPlan<'static>,
}

impl ReaderPlan<'static> {
    async fn start_at(
        mut self,
        reason: Option<&'static str>,
    ) -> Result<(CoreOcr, ReaderStatus, Self), &'static str> {
        tauri::async_runtime::spawn_blocking(move || {
            let (client, status) = self.try_open(reason, |reader| {
                reader
                    .open()
                    .map_err(|e| reader_failure(&e).unwrap_or("initFailed"))
            })?;
            Ok((client, status, self))
        })
        .await
        .map_err(|_| "initFailed")?
    }

    pub async fn open(self) -> Result<ReadingSession, String> {
        let (client, status, remaining) = self.start_at(None).await?;
        Ok(ReadingSession {
            client,
            status: std::sync::Arc::new(std::sync::Mutex::new(status)),
            remaining,
        })
    }
}

impl ReadingSession {
    // Core may need to reopen its worker between frames. A reader failure moves
    // Automatic to its next installed reader; otherwise, and when no other reader
    // opens, the frame error keeps the capture retry policy, as before #486.
    pub async fn recover(&mut self, error: &OcrError, scale: f64) -> Option<ReaderStatus> {
        let reason = reader_failure(error)?;
        if self.remaining.profile != Profile::Automatic || self.remaining.candidates.is_empty() {
            return None;
        }
        let plan = ReaderPlan {
            candidates: std::mem::take(&mut self.remaining.candidates),
            requested: self.remaining.requested.clone(),
            ..self.remaining
        };
        let (client, status, remaining) = plan.start_at(Some(reason)).await.ok()?;
        self.client = client.for_capture_scale(scale);
        self.remaining = remaining;
        *crate::sync_utils::lock_or_recover(&self.status) = status.clone();
        Some(status)
    }
}

#[cfg(test)]
impl ReaderStatus {
    pub(crate) fn fixture() -> std::sync::Arc<std::sync::Mutex<Self>> {
        std::sync::Arc::new(std::sync::Mutex::new(Self {
            profile: Profile::Automatic,
            choice_origin: "unknown",
            reader: "embedded".into(),
            reason: None,
            requested: "embedded".into(),
        }))
    }
}

#[cfg(test)]
#[path = "reader_tests.rs"]
mod tests;
