//! The Runtime Diagnostics record, schema version 1.
//!
//! The record holds enum codes, registry tags, version strings and numbers. It
//! has no free-text field, and `validate` rejects any string that is not a
//! short token. The published schema is
//! `docs/schemas/runtime-diagnostics.v1.schema.json`; keep both in step. `lines`
//! is not part of it: only usage statistics read it, and feedback leaves it out.
use crate::subtitle_queue::LineCounts;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

pub(crate) const SCHEMA_VERSION: u32 = 1;
const MAX_FALLBACKS: usize = 8;
const MAX_ERROR_CODES: usize = 32;
const MAX_LATENCY_MS: u32 = 3_600_000;
pub(crate) const MAX_LINES: u32 = 10_000_000;
const MAX_DURATION_SECONDS: u64 = 366 * 24 * 60 * 60;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Channel {
    Direct,
    Store,
    Portable,
    Development,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Architecture {
    X64,
    Arm64,
    Other,
}

/// The reader Profile the user chose. Not the build label in `app_logging`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum RecognitionProfile {
    Automatic,
    Compatibility,
    Custom,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ChoiceOrigin {
    User,
    Default,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum RoutingOrigin {
    Automatic,
    Explicit,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ReaderKind {
    Embedded,
    Windows,
    Pack,
    Unknown,
}

/// `id` is the Windows language tag or the pack id; embedded readers have none.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct ReaderRef {
    pub kind: ReaderKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
}

impl ReaderRef {
    /// Parse the session reader identity: `embedded`, `windows:<tag>` or `pack:<id>`.
    pub(crate) fn parse(identity: &str) -> Self {
        let (kind, id) = match identity.split_once(':') {
            None if identity == "embedded" => (ReaderKind::Embedded, None),
            Some(("windows", tag)) => (ReaderKind::Windows, Some(tag)),
            Some(("pack", id)) => (ReaderKind::Pack, Some(id)),
            _ => (ReaderKind::Unknown, None),
        };
        Self {
            kind,
            id: id.map(str::to_owned),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Backend {
    Cpu,
    Gpu,
    Npu,
    Unknown,
}

impl Backend {
    pub(crate) fn from_core(label: &str) -> Self {
        match label {
            "cpu" => Self::Cpu,
            "gpu" => Self::Gpu,
            "npu" => Self::Npu,
            _ => Self::Unknown,
        }
    }
}

/// Why the translation backend is the one that ran.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum BackendReason {
    Accelerated,
    CpuLocked,
    CpuOnlySetting,
    NoAccelerator,
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum FallbackReason {
    PackMissing,
    PackCorrupt,
    InitFailed,
    WindowsLanguageMissing,
    ReaderUnavailable,
}

impl FallbackReason {
    pub(crate) fn from_code(code: &str) -> Option<Self> {
        Some(match code {
            "packMissing" => Self::PackMissing,
            "packCorrupt" => Self::PackCorrupt,
            "initFailed" => Self::InitFailed,
            "windowsLanguageMissing" => Self::WindowsLanguageMissing,
            "readerUnavailable" => Self::ReaderUnavailable,
            _ => return None,
        })
    }
}

/// Medians over the last five displayed cues, the same window the island shows.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Latency {
    pub recognition_ms: Option<u32>,
    pub translation_ms: Option<u32>,
    pub end_to_end_ms: Option<u32>,
}

/// What became of the session's subtitle lines. Each line counts once.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Lines {
    pub total: u32,
    pub recovered: u32,
    pub timeout: u32,
    pub failed: u32,
    pub behind: u32,
    pub not_ready: u32,
}

impl Lines {
    pub(crate) fn missed(&self) -> u32 {
        [self.timeout, self.failed, self.behind, self.not_ready]
            .into_iter()
            .fold(0, u32::saturating_add)
    }

    pub(super) fn add(&mut self, counts: LineCounts) {
        // A full counter stops, so that its parts still add up.
        if self.total.saturating_add(counts.total) > MAX_LINES {
            return;
        }
        self.total += counts.total;
        self.recovered += counts.recovered;
        self.timeout += counts.timeout;
        self.failed += counts.failed;
        self.behind += counts.behind;
        self.not_ready += counts.not_ready;
    }

    fn valid(&self) -> bool {
        self.total <= MAX_LINES && self.recovered.saturating_add(self.missed()) <= self.total
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Record {
    pub schema_version: u32,
    pub app_version: String,
    pub core_version: String,
    pub channel: Channel,
    pub architecture: Architecture,
    pub windows_build: u32,
    pub recognition_profile: RecognitionProfile,
    pub profile_choice_origin: ChoiceOrigin,
    pub routing_origin: RoutingOrigin,
    pub requested_reader: ReaderRef,
    pub actual_reader: ReaderRef,
    pub language_registry_version: Option<u32>,
    pub source_tag: String,
    pub target_tag: String,
    pub translation_backend: Backend,
    pub backend_reason: BackendReason,
    pub model_id: String,
    pub fallback_reasons: Vec<FallbackReason>,
    pub error_counts: BTreeMap<String, u32>,
    pub latency: Latency,
    pub duration_seconds: u64,
    /// None for a session that translates all text, where a line is no subtitle.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lines: Option<Lines>,
}

fn token(value: &str, max: usize, extra: &[char]) -> bool {
    (1..=max).contains(&value.len())
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || extra.contains(&c))
}

fn version(value: &str) -> bool {
    value == "unknown" || token(value, 32, &['.', '-', '+'])
}

fn tag(value: &str) -> bool {
    token(value, 35, &['-'])
}

fn support_code(value: &str) -> bool {
    value.starts_with(|c: char| c.is_ascii_uppercase())
        && token(value, 48, &['_'])
        && !value.chars().any(|c| c.is_ascii_lowercase())
}

fn reader(value: &ReaderRef) -> bool {
    match (&value.kind, &value.id) {
        (ReaderKind::Windows | ReaderKind::Pack, Some(id)) => token(id, 48, &['-', '_']),
        (ReaderKind::Embedded | ReaderKind::Unknown, None) => true,
        _ => false,
    }
}

impl Record {
    /// Checked before encryption: the receiver cannot read the archive.
    pub(crate) fn validate(&self) -> Result<(), &'static str> {
        let bounded = |value: Option<u32>| value.is_none_or(|ms| ms <= MAX_LATENCY_MS);
        let valid = self.schema_version == SCHEMA_VERSION
            && version(&self.app_version)
            && version(&self.core_version)
            && (1..=1_000_000).contains(&self.windows_build)
            && reader(&self.requested_reader)
            && reader(&self.actual_reader)
            && tag(&self.source_tag)
            && tag(&self.target_tag)
            && (self.model_id == "unknown" || token(&self.model_id, 96, &['.', '-', '_', '+']))
            && self.fallback_reasons.len() <= MAX_FALLBACKS
            && self.error_counts.len() <= MAX_ERROR_CODES
            && self.error_counts.keys().all(|code| support_code(code))
            && bounded(self.latency.recognition_ms)
            && bounded(self.latency.translation_ms)
            && bounded(self.latency.end_to_end_ms)
            && self.duration_seconds <= MAX_DURATION_SECONDS
            && self.lines.is_none_or(|lines| lines.valid());
        if valid {
            Ok(())
        } else {
            Err("RUNTIME_DIAGNOSTICS_INVALID")
        }
    }
}
