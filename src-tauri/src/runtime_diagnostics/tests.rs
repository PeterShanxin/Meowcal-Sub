use super::record::*;
use super::store;
use super::tracker::*;
use serde_json::Value;
use std::path::PathBuf;
use std::time::{Duration, SystemTime};

fn observation(profile: RecognitionProfile, actual: &str) -> ReaderObservation {
    ReaderObservation {
        profile,
        origin: ChoiceOrigin::Default,
        requested: "pack:korean".into(),
        actual: actual.into(),
        reason: None,
    }
}

fn tracker() -> Tracker {
    Tracker::new(SessionFacts {
        session_id: 7,
        source_tag: "ko",
        target_tag: "en",
        cpu_only: false,
        registry_version: Some(3),
        reader: observation(RecognitionProfile::Automatic, "pack:korean"),
        core: Some(CoreFacts {
            version: "0.3.2".into(),
            model: "fictional-model-1.8b".into(),
            cpu_locked: false,
        }),
    })
}

pub(super) fn record() -> Record {
    let mut tracker = tracker();
    tracker.backend("npu");
    tracker.failure("TRANSLATION_TIMEOUT");
    tracker.cue(40, 300, 700);
    tracker.snapshot()
}

struct Folder(PathBuf);
impl Folder {
    fn new() -> Self {
        let path =
            std::env::temp_dir().join(format!("runtime-diagnostics-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }
}
impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn keys(value: &Value) -> Vec<String> {
    let mut keys: Vec<String> = value.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    keys
}

#[test]
fn the_record_has_only_the_published_fields() {
    let value = serde_json::to_value(record()).unwrap();
    let schema: Value = serde_json::from_str(include_str!(
        "../../../docs/schemas/runtime-diagnostics.v1.schema.json"
    ))
    .unwrap();
    assert_eq!(keys(&value), keys(&schema["properties"]));
    assert_eq!(
        keys(&value["latency"]),
        keys(&schema["properties"]["latency"]["properties"])
    );
    let allowed = |name: &str| -> Vec<String> {
        schema["properties"][name]["enum"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap().to_owned())
            .collect()
    };
    for (name, enumerated) in [
        ("channel", serde_json::to_value(Channel::Direct)),
        ("architecture", serde_json::to_value(Architecture::Arm64)),
        ("translationBackend", serde_json::to_value(Backend::Npu)),
        (
            "backendReason",
            serde_json::to_value(BackendReason::CpuLocked),
        ),
        (
            "routingOrigin",
            serde_json::to_value(RoutingOrigin::Explicit),
        ),
    ] {
        let code = enumerated.unwrap();
        assert!(
            allowed(name).contains(&code.as_str().unwrap().to_owned()),
            "{name}"
        );
    }
    assert_eq!(
        schema["properties"]["schemaVersion"]["const"],
        SCHEMA_VERSION
    );
}

#[test]
fn every_text_value_is_a_code_or_a_token() {
    let mut value = serde_json::to_value(record()).unwrap();
    value["requestedReader"] = serde_json::to_value(ReaderRef::parse("windows:ja")).unwrap();
    fn walk(value: &Value, found: &mut Vec<String>) {
        match value {
            Value::String(text) => found.push(text.clone()),
            Value::Array(items) => items.iter().for_each(|item| walk(item, found)),
            Value::Object(map) => {
                for (key, inner) in map {
                    found.push(key.clone());
                    walk(inner, found);
                }
            }
            _ => {}
        }
    }
    let mut found = Vec::new();
    walk(&value, &mut found);
    assert!(!found.is_empty());
    for text in found {
        assert!(
            text.len() <= 96
                && text
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "._+-".contains(c)),
            "{text:?} is not a code"
        );
    }
}

#[test]
fn validation_rejects_text_that_is_not_a_code() {
    assert!(record().validate().is_ok());
    let private = [
        "Moonrise at the observatory",
        "C:\\Users\\fixture",
        "a b",
        "",
        "é",
    ];
    for text in private {
        for edit in [
            |r: &mut Record, t: &str| r.source_tag = t.into(),
            |r: &mut Record, t: &str| r.target_tag = t.into(),
            |r: &mut Record, t: &str| r.model_id = t.into(),
            |r: &mut Record, t: &str| r.app_version = t.into(),
            |r: &mut Record, t: &str| r.core_version = t.into(),
            |r: &mut Record, t: &str| r.actual_reader.id = Some(t.into()),
            |r: &mut Record, t: &str| {
                r.error_counts.insert(t.into(), 1);
            },
        ] {
            let mut invalid = record();
            edit(&mut invalid, text);
            assert!(invalid.validate().is_err(), "{text:?} was accepted");
        }
    }
    let mut lowercase = record();
    lowercase
        .error_counts
        .insert("translation_failed".into(), 1);
    assert!(lowercase.validate().is_err());
    let mut out_of_range = record();
    out_of_range.latency.end_to_end_ms = Some(u32::MAX);
    assert!(out_of_range.validate().is_err());
    let mut unknown_field = serde_json::to_value(record()).unwrap();
    unknown_field["subtitle"] = "Moonrise".into();
    assert!(serde_json::from_value::<Record>(unknown_field).is_err());
}

#[test]
fn readers_parse_from_the_session_identity() {
    assert_eq!(ReaderRef::parse("embedded").kind, ReaderKind::Embedded);
    let windows = ReaderRef::parse("windows:ko");
    assert_eq!(
        (windows.kind, windows.id.as_deref()),
        (ReaderKind::Windows, Some("ko"))
    );
    let pack = ReaderRef::parse("pack:eslav");
    assert_eq!(
        (pack.kind, pack.id.as_deref()),
        (ReaderKind::Pack, Some("eslav"))
    );
    assert_eq!(ReaderRef::parse("evaluation").kind, ReaderKind::Unknown);
}

#[test]
fn latency_is_the_islands_median_of_the_last_five_cues() {
    let mut tracker = tracker();
    assert_eq!(tracker.snapshot().latency, Latency::default());
    for total in [900, 100, 300, 200, 400, 500] {
        tracker.cue(10, 20, total);
    }
    // 900 left the window; 100, 200, 300, 400, 500 remain.
    assert_eq!(tracker.snapshot().latency.end_to_end_ms, Some(300));
    tracker.cue(10, 20, 600);
    // 200, 300, 400, 500, 600.
    assert_eq!(tracker.snapshot().latency.end_to_end_ms, Some(400));
    let mut even = super::tracker::Tracker::new(SessionFacts {
        core: None,
        ..facts()
    });
    for total in [100, 200, 300, 400] {
        even.cue(1, 1, total);
    }
    assert_eq!(even.snapshot().latency.end_to_end_ms, Some(250));
    assert_eq!(even.snapshot().latency.recognition_ms, Some(1));
}

fn facts() -> SessionFacts<'static> {
    SessionFacts {
        session_id: 1,
        source_tag: "en",
        target_tag: "zh-Hans",
        cpu_only: false,
        registry_version: None,
        reader: observation(RecognitionProfile::Compatibility, "windows:en"),
        core: None,
    }
}

#[test]
fn the_session_reports_readers_fallbacks_errors_and_backend() {
    let mut tracker = tracker();
    tracker.reader_changed(&ReaderObservation {
        reason: Some("packMissing"),
        ..observation(RecognitionProfile::Automatic, "windows:ko")
    });
    tracker.reader_changed(&ReaderObservation {
        reason: Some("packMissing"),
        ..observation(RecognitionProfile::Automatic, "windows:ko")
    });
    tracker.reader_changed(&ReaderObservation {
        reason: Some("not a known code"),
        ..observation(RecognitionProfile::Automatic, "windows:ko")
    });
    for code in ["OCR_FAILED", "OCR_FAILED", "CAPTURE_FAILED"] {
        tracker.failure(code);
    }
    tracker.backend("gpu");
    let record = tracker.snapshot();
    assert_eq!(record.requested_reader, ReaderRef::parse("pack:korean"));
    assert_eq!(record.actual_reader, ReaderRef::parse("windows:ko"));
    assert_eq!(record.routing_origin, RoutingOrigin::Automatic);
    assert_eq!(record.fallback_reasons, [FallbackReason::PackMissing]);
    assert_eq!(record.error_counts["OCR_FAILED"], 2);
    assert_eq!(record.error_counts["CAPTURE_FAILED"], 1);
    assert_eq!(record.translation_backend, Backend::Gpu);
    assert_eq!(record.backend_reason, BackendReason::Accelerated);
    assert_eq!(record.core_version, "0.3.2");
    assert_eq!(record.model_id, "fictional-model-1.8b");
    assert!(record.validate().is_ok());
}

#[test]
fn an_explicit_profile_routes_explicitly_and_cpu_reasons_are_distinguished() {
    let mut tracker = Tracker::new(SessionFacts {
        cpu_only: true,
        ..facts()
    });
    tracker.backend("cpu");
    let record = tracker.snapshot();
    assert_eq!(record.routing_origin, RoutingOrigin::Explicit);
    assert_eq!(
        record.recognition_profile,
        RecognitionProfile::Compatibility
    );
    assert_eq!(record.backend_reason, BackendReason::CpuOnlySetting);

    let mut locked = tracker_with_lock(true);
    locked.backend("cpu");
    assert_eq!(locked.snapshot().backend_reason, BackendReason::CpuLocked);
    let mut plain = tracker_with_lock(false);
    plain.backend("cpu");
    // A CPU result alone does not tell us which alternatives were available.
    assert_eq!(plain.snapshot().backend_reason, BackendReason::Unknown);
    assert_eq!(
        tracker_with_lock(false).snapshot().backend_reason,
        BackendReason::Unknown
    );
}

fn tracker_with_lock(cpu_locked: bool) -> Tracker {
    Tracker::new(SessionFacts {
        core: Some(CoreFacts {
            version: "0.3.2".into(),
            model: String::new(),
            cpu_locked,
        }),
        ..facts()
    })
}

#[test]
fn the_error_table_stays_bounded() {
    let mut tracker = tracker();
    for n in 0..100 {
        tracker.failure(&format!("ERROR_{n}"));
    }
    assert_eq!(tracker.snapshot().error_counts.len(), 32);
    assert!(tracker.snapshot().validate().is_ok());
}

#[test]
fn the_duration_stops_when_the_session_ends() {
    let mut tracker = tracker();
    tracker.finish();
    let first = tracker.snapshot().duration_seconds;
    tracker.finish();
    assert_eq!(tracker.snapshot().duration_seconds, first);
}

#[test]
fn logging_off_keeps_the_record_off_the_disk() {
    let folder = Folder::new();
    let path = store::file_in(&folder.0, "dev", 7);
    store::persist(&path, &record(), true).unwrap();
    assert!(std::fs::read_dir(&folder.0).unwrap().next().is_none());
    assert!(store::latest(&folder.0, SystemTime::now()).is_none());
    store::persist(&path, &record(), false).unwrap();
    assert!(store::latest(&folder.0, SystemTime::now()).is_some());
}

#[test]
fn an_invalid_record_is_never_saved() {
    let folder = Folder::new();
    let mut invalid = record();
    invalid.source_tag = "Moonrise at the observatory".into();
    let path = store::file_in(&folder.0, "dev", 7);
    assert!(store::persist(&path, &invalid, false).is_err());
    assert!(!path.exists());
}

#[test]
fn saved_records_expire_and_a_damaged_one_is_skipped() {
    let folder = Folder::new();
    let old = folder.0.join("a.runtime.json");
    let fresh = folder.0.join("b.runtime.json");
    let damaged = folder.0.join("c.runtime.json");
    store::persist(&old, &record(), false).unwrap();
    store::persist(&fresh, &record(), false).unwrap();
    std::fs::write(&damaged, b"{\"subtitle\":\"Moonrise\"}").unwrap();
    let later = SystemTime::now() + store::RETENTION + Duration::from_secs(60);
    assert!(store::latest(&folder.0, later).is_none());
    assert!(store::latest(&folder.0, SystemTime::now()).is_some());
    std::fs::remove_file(&fresh).unwrap();
    std::fs::remove_file(&old).unwrap();
    assert!(store::latest(&folder.0, SystemTime::now()).is_none());
}

#[test]
fn only_this_runs_records_are_removed_when_logging_turns_off() {
    let folder = Folder::new();
    let own = store::file_in(&folder.0, "dev", 7);
    let other = folder
        .0
        .join("meowcal-sub_dev_2026-01-01_00-00-00_1_s1.runtime.json");
    let log = folder
        .0
        .join(format!("meowcal-sub_dev_x_{}.log", std::process::id()));
    for path in [&own, &other] {
        store::persist(path, &record(), false).unwrap();
    }
    std::fs::write(&log, b"log").unwrap();
    store::remove_process_records(&folder.0);
    assert!(!own.exists());
    assert!(other.exists());
    assert!(log.exists());
}
