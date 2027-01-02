//! Builds one session's record from the events the pipeline already reports.
use super::record::*;
use crate::subtitle_queue::LineCounts;
use std::collections::{BTreeMap, VecDeque};
use std::time::{Duration, Instant};

/// The latency window the translation island shows.
const WINDOW: usize = 5;

/// What the reader plan reports for the session. Strings are the existing
/// `ReaderStatus` identities and reason codes.
pub(crate) struct ReaderObservation {
    pub profile: RecognitionProfile,
    pub origin: ChoiceOrigin,
    pub requested: String,
    pub actual: String,
    pub reason: Option<&'static str>,
}

/// Facts from Core's status that the session cannot know by itself.
#[derive(Clone, Default)]
pub(crate) struct CoreFacts {
    pub version: String,
    pub model: String,
    pub cpu_locked: bool,
}

pub(crate) struct SessionFacts<'a> {
    pub session_id: u64,
    pub source_tag: &'a str,
    pub target_tag: &'a str,
    pub cpu_only: bool,
    /// Whether the session translates subtitles only, so that lines count.
    pub counts_lines: bool,
    pub registry_version: Option<u32>,
    pub reader: ReaderObservation,
    pub core: Option<CoreFacts>,
}

#[derive(Default)]
struct Recent(VecDeque<u64>);

impl Recent {
    fn push(&mut self, value: u64) {
        self.0.push_back(value);
        if self.0.len() > WINDOW {
            self.0.pop_front();
        }
    }

    /// The island's median: the mean of the two middle values for an even count.
    fn median(&self) -> Option<u32> {
        let mut sorted: Vec<u64> = self.0.iter().copied().collect();
        sorted.sort_unstable();
        let (low, high) = (
            sorted.get((sorted.len().checked_sub(1)?) / 2)?,
            sorted.get(sorted.len() / 2)?,
        );
        Some(u32::try_from((low + high).div_ceil(2)).unwrap_or(u32::MAX))
    }
}

pub(crate) struct Tracker {
    pub(super) session_id: u64,
    record: Record,
    started: Instant,
    pub(super) ended: Option<Duration>,
    pub(super) started_at: std::time::SystemTime,
    cpu_only: bool,
    cpu_locked: bool,
    recognition: Recent,
    translation: Recent,
    end_to_end: Recent,
    /// The record's file beside the session logs, when this process has one.
    pub(super) file: Option<std::path::PathBuf>,
    pub(super) last_saved: Instant,
}

impl Tracker {
    pub(crate) fn new(facts: SessionFacts<'_>) -> Self {
        let SessionFacts {
            session_id,
            source_tag,
            target_tag,
            cpu_only,
            counts_lines,
            registry_version,
            reader,
            core,
        } = facts;
        let mut tracker = Self {
            session_id,
            record: Record {
                schema_version: SCHEMA_VERSION,
                app_version: env!("CARGO_PKG_VERSION").to_owned(),
                core_version: "unknown".into(),
                channel: channel(),
                architecture: architecture(),
                windows_build: windows_version::OsVersion::current().build,
                recognition_profile: reader.profile,
                profile_choice_origin: reader.origin,
                routing_origin: RoutingOrigin::Automatic,
                requested_reader: ReaderRef::parse(&reader.requested),
                actual_reader: ReaderRef::parse(&reader.actual),
                language_registry_version: registry_version,
                source_tag: source_tag.to_owned(),
                target_tag: target_tag.to_owned(),
                translation_backend: Backend::Unknown,
                backend_reason: BackendReason::Unknown,
                model_id: "unknown".into(),
                fallback_reasons: Vec::new(),
                error_counts: BTreeMap::new(),
                latency: Latency::default(),
                duration_seconds: 0,
                lines: counts_lines.then(Lines::default),
            },
            started: Instant::now(),
            ended: None,
            started_at: std::time::SystemTime::now(),
            cpu_only,
            cpu_locked: false,
            recognition: Recent::default(),
            translation: Recent::default(),
            end_to_end: Recent::default(),
            file: None,
            last_saved: Instant::now(),
        };
        tracker.reader_changed(&reader);
        if let Some(core) = core {
            tracker.set_core(core);
        }
        tracker
    }

    fn set_core(&mut self, core: CoreFacts) {
        if !core.version.is_empty() {
            self.record.core_version = core.version;
        }
        if !core.model.is_empty() {
            self.record.model_id = core.model;
        }
        self.cpu_locked = core.cpu_locked;
    }

    /// Automatic moved to another reader, or the session opened one.
    pub(crate) fn reader_changed(&mut self, reader: &ReaderObservation) {
        self.record.recognition_profile = reader.profile;
        self.record.profile_choice_origin = reader.origin;
        self.record.routing_origin = match reader.profile {
            RecognitionProfile::Automatic => RoutingOrigin::Automatic,
            _ => RoutingOrigin::Explicit,
        };
        self.record.actual_reader = ReaderRef::parse(&reader.actual);
        if let Some(reason) = reader.reason.and_then(FallbackReason::from_code) {
            let reasons = &mut self.record.fallback_reasons;
            if !reasons.contains(&reason) && reasons.len() < 8 {
                reasons.push(reason);
            }
        }
    }

    pub(crate) fn cue(
        &mut self,
        recognition_ms: u64,
        translation_ms: u64,
        total_ms: u64,
        core: Option<CoreFacts>,
    ) {
        // Inference recovery can lock Core to the CPU without a version change.
        if let Some(core) = core {
            self.set_core(core);
        }
        self.recognition.push(recognition_ms);
        self.translation.push(translation_ms);
        self.end_to_end.push(total_ms);
    }

    pub(crate) fn backend(&mut self, label: &str) {
        self.record.translation_backend = Backend::from_core(label);
    }

    pub(crate) fn failure(&mut self, code: &str) {
        let counts = &mut self.record.error_counts;
        if counts.len() < 32 || counts.contains_key(code) {
            let count = counts.entry(code.to_owned()).or_default();
            *count = count.saturating_add(1);
        }
    }

    pub(crate) fn lines(&mut self, counts: LineCounts) {
        if let Some(lines) = &mut self.record.lines {
            lines.add(counts);
        }
    }

    pub(crate) fn finish(&mut self) {
        self.ended.get_or_insert_with(|| self.started.elapsed());
    }

    pub(crate) fn snapshot(&self) -> Record {
        let mut record = self.record.clone();
        record.latency = Latency {
            recognition_ms: self.recognition.median(),
            translation_ms: self.translation.median(),
            end_to_end_ms: self.end_to_end.median(),
        };
        record.duration_seconds = self
            .ended
            .unwrap_or_else(|| self.started.elapsed())
            .as_secs();
        record.backend_reason = match record.translation_backend {
            Backend::Gpu | Backend::Npu => BackendReason::Accelerated,
            _ if self.cpu_only => BackendReason::CpuOnlySetting,
            _ if self.cpu_locked => BackendReason::CpuLocked,
            // CPU may have won calibration against an available GPU.
            Backend::Cpu | Backend::Unknown => BackendReason::Unknown,
        };
        record
    }
}

pub(super) fn channel() -> Channel {
    use crate::app_profile::AppProfile::*;
    match crate::app_profile::AppProfile::current() {
        Production => Channel::Direct,
        Store => Channel::Store,
        Portable => Channel::Portable,
        Development | StoreDevelopment => Channel::Development,
    }
}

fn architecture() -> Architecture {
    if cfg!(target_arch = "aarch64") {
        Architecture::Arm64
    } else if cfg!(target_arch = "x86_64") {
        Architecture::X64
    } else {
        Architecture::Other
    }
}
