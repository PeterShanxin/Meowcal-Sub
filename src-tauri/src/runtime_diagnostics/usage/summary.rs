//! The receiver owns schemas 2, 4 and 5 in services/feedback/usage-schema.mjs.
//! Only fields defined here can cross the network.
use super::super::record::{
    Architecture, Backend, ChoiceOrigin, FallbackReason, ReaderKind, RecognitionProfile, Record,
    MAX_LINES,
};
use super::installation::Contribution;
use super::theme::Theme;
use meowcal_core::language_catalog::{LanguageCatalog, Reader};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use uuid::Uuid;

const LIMITS: [u32; 5] = [500, 1_000, 2_000, 4_000, 8_000];
const MAX_BYTES: usize = 65_536;
const MAX_ROWS: usize = 256;
// This also bounds every bucket and the number of local retry references.
const MAX_COUNT: usize = 10_000;

// Only diagnostics emitted as failed stages in feedback::trace::observe.
// Each code counts affected sessions, never individual frame failures.
pub(super) const CODES: [&str; 6] = [
    "CAPTURE_FAILED",
    "DISPLAY_CHANGED",
    "OCR_FAILED",
    "OVERLAY_SEND_FAILED",
    "TRANSLATION_FAILED",
    "TRANSLATION_TIMEOUT",
];

#[derive(Serialize, PartialEq, Eq)]
struct Dimensions {
    version: String,
    arch: Architecture,
    source: &'static str,
    target: &'static str,
    profile: RecognitionProfile,
    reader: String,
    routing: ChoiceOrigin,
    backend: Backend,
    fallback: Reason,
}

#[derive(Serialize, PartialEq, Eq)]
#[serde(untagged)]
enum Reason {
    Code(FallbackReason),
    None(&'static str),
}

/// What schema 5 adds to a summary beside the lines of each row.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub(super) struct Details {
    /// None until the main window has said which theme it shows.
    pub theme: Option<Theme>,
}

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct MissedLines {
    timeout: u32,
    failed: u32,
    behind: u32,
    not_ready: u32,
}

#[derive(Clone, Copy, Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct RowLines {
    total: u32,
    recovered: u32,
    missed_sessions: u16,
    missed: MissedLines,
}

impl RowLines {
    /// Adds one session, or nothing when the row would pass the receiver's limit.
    fn add(&mut self, record: &Record) -> Option<()> {
        let lines = record.lines.unwrap_or_default();
        let total = self.total.checked_add(lines.total)?;
        if total > MAX_LINES {
            return None;
        }
        self.total = total;
        self.recovered += lines.recovered;
        self.missed_sessions += u16::from(lines.missed() > 0);
        self.missed.timeout += lines.timeout;
        self.missed.failed += lines.failed;
        self.missed.behind += lines.behind;
        self.missed.not_ready += lines.not_ready;
        Some(())
    }
}

#[derive(Serialize)]
struct Row {
    #[serde(flatten)]
    dimensions: Dimensions,
    latency: [u16; 7],
    #[serde(rename = "errorCounts")]
    errors: BTreeMap<&'static str, u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    lines: Option<RowLines>,
}

#[derive(Serialize)]
struct Summary<'a> {
    schema: u8,
    summary: Uuid,
    #[serde(skip_serializing_if = "Option::is_none")]
    contribution: Option<&'a Contribution>,
    #[serde(flatten)]
    details: Option<&'a Details>,
    sessions: Vec<Row>,
}

pub(super) fn valid_version(version: &str) -> bool {
    let mut parts = version.split('.');
    (0..3).all(|_| {
        parts.next().is_some_and(|part| {
            (1..=4).contains(&part.len())
                && (part.len() == 1 || !part.starts_with('0'))
                && part.bytes().all(|b| b.is_ascii_digit())
        })
    }) && parts.next().is_none()
}

impl Dimensions {
    fn from_record(record: &Record) -> Option<Self> {
        record.validate().ok()?;
        if record.architecture == Architecture::Other || !valid_version(&record.app_version) {
            return None;
        }
        // Never pass arbitrary strings from a log file to the receiver. Use the
        // shipped registry to resolve both languages and the reader pack.
        let registry = LanguageCatalog::shipped();
        let source = registry.resolve(&record.source_tag)?;
        let target = registry.resolve(&record.target_tag)?;
        let reader = match record.actual_reader.kind {
            ReaderKind::Embedded => "ppocr-v6".into(),
            ReaderKind::Windows => "windows-ocr".into(),
            ReaderKind::Unknown => "unknown".into(),
            ReaderKind::Pack => {
                let pack = record.actual_reader.id.as_deref()?;
                source.readers.iter().find_map(|entry| match entry {
                    Reader::Pack { id, .. } if id == pack && id.len() <= 35 => {
                        Some(format!("pack-{id}"))
                    }
                    _ => None,
                })?
            }
        };
        Some(Self {
            version: record.app_version.clone(),
            arch: record.architecture,
            source: &source.tag,
            target: &target.tag,
            profile: record.recognition_profile,
            reader,
            // The wire schema calls the origin of the Profile choice "routing".
            routing: record.profile_choice_origin,
            backend: record.translation_backend,
            // A session counts once, including when several readers failed.
            fallback: record
                .fallback_reasons
                .first()
                .copied()
                .map_or(Reason::None("none"), Reason::Code),
        })
    }
}

pub(super) struct Batch {
    pub id: Uuid,
    pub keys: Vec<String>,
    pub body: String,
    pub observed_errors: Vec<String>,
}

impl Batch {
    #[cfg(test)]
    pub fn build<'a>(
        id: Uuid,
        records: impl Iterator<Item = (&'a String, &'a Record)>,
    ) -> Option<Self> {
        Self::build_for(id, records, None, None)
    }

    /// `contribution` makes a schema 4 summary, and `details` with it a schema 5 one.
    pub fn build_for<'a>(
        id: Uuid,
        records: impl Iterator<Item = (&'a String, &'a Record)>,
        contribution: Option<&Contribution>,
        details: Option<&Details>,
    ) -> Option<Self> {
        if id.get_version() != Some(uuid::Version::Random)
            || id.get_variant() != uuid::Variant::RFC4122
        {
            return None;
        }
        let mut summary = Summary {
            schema: match (contribution, details) {
                (None, _) => 2,
                (Some(_), None) => 4,
                (Some(_), Some(_)) => 5,
            },
            summary: id,
            contribution,
            details,
            sessions: Vec::new(),
        };
        let mut keys = Vec::new();
        let mut bytes = serde_json::to_string(&summary).ok()?.len();
        for (key, record) in records {
            let Some(dimensions) = Dimensions::from_record(record) else {
                continue;
            };
            let bucket = record
                .latency
                .end_to_end_ms
                .map_or(6, |n| LIMITS.partition_point(|&limit| limit <= n));
            let existing = summary
                .sessions
                .iter()
                .position(|row| row.dimensions == dimensions);
            if existing.is_none() && summary.sessions.len() == MAX_ROWS {
                break;
            }
            let mut row = Row {
                dimensions,
                latency: [0; 7],
                errors: CODES.into_iter().map(|code| (code, 0)).collect(),
                lines: details.map(|_| RowLines::default()),
            };
            let mut delta = 0;
            if let Some(index) = existing {
                row.latency = summary.sessions[index].latency;
                row.errors = summary.sessions[index].errors.clone();
                row.lines = summary.sessions[index].lines;
            }
            if let Some(lines) = &mut row.lines {
                let before = serde_json::to_string(lines).ok()?.len();
                if lines.add(record).is_none() {
                    break;
                }
                delta += serde_json::to_string(lines).ok()?.len() - before;
            }
            let mut increment = |count: &mut u16| {
                if matches!(*count, 9 | 99 | 999 | 9999) {
                    delta += 1;
                }
                *count += 1;
            };
            increment(&mut row.latency[bucket]);
            for (code, count) in &mut row.errors {
                if record.error_counts.get(*code).is_some_and(|n| *n > 0) {
                    increment(count);
                }
            }
            if let Some(index) = existing {
                bytes += delta;
                if bytes > MAX_BYTES {
                    break;
                }
                summary.sessions[index] = row;
            } else {
                bytes += usize::from(!summary.sessions.is_empty())
                    + serde_json::to_string(&row).ok()?.len();
                if bytes > MAX_BYTES {
                    break;
                }
                summary.sessions.push(row);
            }
            keys.push(key.clone());
            if keys.len() == MAX_COUNT {
                break;
            }
        }
        let body = if contribution.is_some() {
            // The candidate and an exact retry use the same serialized key order.
            serde_json::to_string(&serde_json::to_value(&summary).ok()?).ok()?
        } else {
            serde_json::to_string(&summary).ok()?
        };
        let observed_errors = CODES
            .iter()
            .filter(|code| {
                summary
                    .sessions
                    .iter()
                    .any(|row| row.errors.get(**code).is_some_and(|count| *count > 0))
            })
            .map(|code| (*code).to_owned())
            .collect();
        (!keys.is_empty() && body.len() <= MAX_BYTES).then_some(Self {
            id,
            keys,
            body,
            observed_errors,
        })
    }

    pub fn set_contribution(&mut self, contribution: &Contribution) -> Option<()> {
        let mut body: serde_json::Value = serde_json::from_str(&self.body).ok()?;
        body["contribution"] = serde_json::to_value(contribution).ok()?;
        self.body = serde_json::to_string(&body).ok()?;
        (self.body.len() <= MAX_BYTES).then_some(())
    }
}
