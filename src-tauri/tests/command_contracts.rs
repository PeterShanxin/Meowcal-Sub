//! Contract tests for command payloads that the frontend reads directly.
//!
//! These live outside `src/` on purpose: they pin the observable command
//! contract, so they keep passing unchanged while the implementation moves
//! between modules. A structural refactor that alters one of these shapes is a
//! visible behavior change, not an extraction.

use meowcal_sub::commands::get_system_info;
use meowcal_sub::config_store::notice::{RecoveryKind, RecoveryNotice};
use meowcal_sub::update_diagnostics::UpdateCheckDiagnostic;

#[test]
fn local_engine_backend_and_phase_keep_their_wire_values() {
    use meowcal_sub::llm::{BackendId, LocalEnginePhase::*};

    for (backend, json, diagnostic) in [
        (BackendId::LocalEngine, r#""localEngine""#, "local_engine"),
        (BackendId::Mock, r#""mock""#, "mock"),
    ] {
        assert_eq!(serde_json::to_string(&backend).unwrap(), json);
        assert_eq!(backend.as_str(), diagnostic);
    }
    for (phase, json) in [
        (NotInstalled, r#""notInstalled""#),
        (NotRunning, r#""notRunning""#),
        (NoModels, r#""noModels""#),
        (Unchecked, r#""unchecked""#),
        (Preparing, r#""preparing""#),
        (Busy, r#""busy""#),
        (Ready, r#""ready""#),
        (Error, r#""error""#),
    ] {
        assert_eq!(serde_json::to_string(&phase).unwrap(), json);
    }
}

#[test]
fn local_engine_status_keeps_the_ipc_and_http_json() {
    use meowcal_sub::llm::{LocalEnginePhase, LocalEngineProbeResult, LocalEngineProbeSnapshot};
    use meowcal_sub::{commands, http_server};

    let probe = LocalEngineProbeSnapshot {
        last_attempt_ms: Some(42),
        last_success_ms: Some(41),
        result: LocalEngineProbeResult::Error,
        error: Some("fixture".into()),
    };
    let ipc = commands::LocalEngineStatus {
        acceleration: None,
        cli_available: true,
        service_running: true,
        service_url: Some("http://127.0.0.1:11436".into()),
        models: vec!["fixture".into()],
        configured_model: None,
        selected_model: Some("fixture".into()),
        notes: "fixture".into(),
        phase: LocalEnginePhase::Error,
        probe: Some(probe),
    };
    let http = http_server::LocalEngineStatus {
        cli_available: ipc.cli_available,
        service_running: ipc.service_running,
        service_url: ipc.service_url.clone(),
        models: ipc.models.clone(),
        configured_model: ipc.configured_model.clone(),
        selected_model: ipc.selected_model.clone(),
        notes: ipc.notes.clone(),
        phase: ipc.phase,
        probe: ipc.probe.clone(),
    };
    let expected = concat!(
        r#"{"cliAvailable":true,"serviceRunning":true,"serviceUrl":"http://127.0.0.1:11436","#,
        r#""models":["fixture"],"configuredModel":null,"selectedModel":"fixture","#,
        r#""notes":"fixture","phase":"error","probe":{"lastAttemptMs":42,"lastSuccessMs":41,"#,
        r#""result":"error","error":"fixture"}}"#,
    );
    assert_eq!(serde_json::to_string(&ipc).unwrap(), expected);
    assert_eq!(serde_json::to_string(&http).unwrap(), expected);

    let ipc = commands::LocalEngineStatus { probe: None, ..ipc };
    let http = http_server::LocalEngineStatus {
        probe: None,
        ..http
    };
    let expected = concat!(
        r#"{"cliAvailable":true,"serviceRunning":true,"serviceUrl":"http://127.0.0.1:11436","#,
        r#""models":["fixture"],"configuredModel":null,"selectedModel":"fixture","#,
        r#""notes":"fixture","phase":"error"}"#,
    );
    assert_eq!(serde_json::to_string(&ipc).unwrap(), expected);
    assert_eq!(serde_json::to_string(&http).unwrap(), expected);
    let ready = commands::LocalEngineStatus {
        phase: LocalEnginePhase::Ready,
        acceleration: Some("cpu".into()),
        ..ipc
    };
    assert_eq!(serde_json::to_value(ready).unwrap()["acceleration"], "cpu");
}

#[test]
fn local_engine_probe_and_model_keep_their_wire_values() {
    use meowcal_sub::llm::{LocalEngineProbeResult, LocalEngineProbeSnapshot, ModelData};

    for (result, expected) in [
        (LocalEngineProbeResult::None, r#"{"result":"none"}"#),
        (LocalEngineProbeResult::Success, r#"{"result":"success"}"#),
        (LocalEngineProbeResult::Timeout, r#"{"result":"timeout"}"#),
        (LocalEngineProbeResult::Error, r#"{"result":"error"}"#),
    ] {
        let snapshot = LocalEngineProbeSnapshot {
            last_attempt_ms: None,
            last_success_ms: None,
            result,
            error: None,
        };
        assert_eq!(serde_json::to_string(&snapshot).unwrap(), expected);
    }
    let model = ModelData {
        id: "fixture".into(),
        object: "model".into(),
    };
    assert_eq!(
        serde_json::to_string(&model).unwrap(),
        r#"{"id":"fixture","object":"model"}"#,
    );
}

#[test]
fn local_engine_config_keeps_its_json_and_read_aliases() {
    use meowcal_sub::config::TranslationConfig;

    let engine = concat!(
        r#"{"model":"fixture","timeoutMs":900,"endpointUrl":null,"#,
        r#""managedRuntime":null,"engineCacheRoot":null,"cpuOnly":true}"#,
    );
    let canonical = format!(r#"{{"enableLocalEngine":false,"localEngine":{engine}}}"#);
    let legacy = format!(r#"{{"enableFoundryLocal":false,"foundryLocal":{engine}}}"#);
    let current: TranslationConfig = serde_json::from_str(&canonical).unwrap();
    let old: TranslationConfig = serde_json::from_str(&legacy).unwrap();
    let current_json = serde_json::to_string(&current).unwrap();
    assert_eq!(serde_json::to_string(&old).unwrap(), current_json);
    assert!(current_json.starts_with(r#"{"enableLocalEngine":false,"#));
    assert!(current_json.contains(&format!(r#""localEngine":{engine}"#)));
    assert_eq!(
        serde_json::to_string(&current.local_engine).unwrap(),
        engine
    );
}

#[test]
fn system_ui_language_returns_a_supported_locale_tag() {
    let locale = meowcal_sub::ui_language::get_system_ui_language();
    assert!(matches!(locale, "en" | "zh-CN"));
    #[cfg(target_os = "windows")]
    {
        let primary_language =
            unsafe { windows::Win32::Globalization::GetUserDefaultUILanguage() } & 0x03ff;
        assert_eq!(
            locale,
            if primary_language == 0x04 {
                "zh-CN"
            } else {
                "en"
            }
        );
    }
}

#[test]
fn update_check_diagnostics_preserve_the_frontend_contract() -> Result<(), serde_json::Error> {
    let value = serde_json::json!({
        "requestId": 7,
        "source": "automatic",
        "intent": "manual",
        "phase": "finished",
        "startedAtMs": 1_700_000_000_000_u64,
        "elapsedMs": 10_000,
        "result": "timeout",
        "errorKind": "timeout"
    });
    let event: UpdateCheckDiagnostic = serde_json::from_value(value.clone())?;
    assert_eq!(serde_json::to_value(event)?, value);
    Ok(())
}

#[test]
fn display_context_uses_camel_case_and_monitor_local_geometry() {
    let value = serde_json::to_value(meowcal_sub::display_session::DisplayContext {
        multiple_displays: true,
        region: Some(meowcal_sub::config::CaptureRegion::new(100, 200, 600, 80)),
        last_areas: true,
        capture_border: true,
        settings_recovery: Some(RecoveryNotice {
            kind: RecoveryKind::InUse,
            backup_saved_at_ms: Some(1_700_000_000_000),
            damaged_file: None,
            can_restart: false,
        }),
    })
    .expect("serialize display context");
    assert_eq!(
        value,
        serde_json::json!({ "multipleDisplays": true,
        "region": { "x": 100, "y": 200, "width": 600, "height": 80 },
        "lastAreas": true, "captureBorder": true,
        "settingsRecovery": { "kind": "inUse", "backupSavedAtMs": 1_700_000_000_000_u64,
            "damagedFile": null, "canRestart": false } })
    );
}

/// The frontend reads `info.is_copilot_plus` and `info.windows_ocr_available`
/// directly, so this payload is snake_case even though most Tauri payloads in
/// this crate are camelCase.
#[test]
fn system_info_serializes_with_snake_case_keys() {
    let value = serde_json::to_value(get_system_info()).expect("serialize system info");
    let object = value.as_object().expect("system info is an object");

    let mut keys: Vec<&str> = object.keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        [
            "arch",
            "is_copilot_plus",
            "os",
            "phi_silica_available",
            "windows_ocr_available",
        ]
    );
}

#[test]
fn system_info_reports_the_host_and_its_capabilities() {
    let info = get_system_info();

    assert_eq!(info.os, std::env::consts::OS);
    assert_eq!(info.arch, std::env::consts::ARCH);
    assert_eq!(
        info.is_copilot_plus,
        cfg!(target_arch = "aarch64") && cfg!(target_os = "windows")
    );
    assert!(!info.phi_silica_available);
    assert_eq!(info.windows_ocr_available, cfg!(target_os = "windows"));
}

#[test]
fn overlay_plate_settings_round_trip_and_restore_only_on_the_saved_surface() {
    use meowcal_sub::config::AppConfig;
    let old: AppConfig = serde_json::from_value(serde_json::json!({ "overlay": {} })).unwrap();
    assert_eq!(
        serde_json::to_value(old.overlay.subtitle_plate).unwrap(),
        serde_json::json!({ "pin": null })
    );
    let value = serde_json::json!({
        "pin": { "x": 30, "y": 42, "monitor": { "deviceId": "internal",
            "bounds": { "x": -200, "y": 0, "width": 3000, "height": 2000 }, "scaleFactor": 1.5 } }
    });
    // Tip counters were persisted by unreleased builds; they load and are dropped.
    let mut stored = value.clone();
    stored["buttonResetTips"] = 2.into();
    stored["doubleClickLearned"] = true.into();
    let config: AppConfig =
        serde_json::from_value(serde_json::json!({"overlay":{"subtitlePlate":stored}})).unwrap();
    let prefs = config.overlay.subtitle_plate;
    assert_eq!(serde_json::to_value(&prefs).unwrap(), value);
    let screen = &prefs.pin.as_ref().unwrap().monitor;
    let mut matching = prefs.clone();
    matching.restore(Some(screen));
    assert_eq!(matching, prefs);
    let mut moved = screen.clone();
    moved.bounds.x += 1;
    let mut scaled = screen.clone();
    scaled.scale_factor = 2.0;
    let mut different = screen.clone();
    different.device_id = "external".into();
    for target in [None, Some(&moved), Some(&scaled), Some(&different)] {
        let mut restored = prefs.clone();
        restored.restore(target);
        assert!(restored.pin.is_none());
    }
}
