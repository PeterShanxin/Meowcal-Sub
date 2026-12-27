use super::*;
use crate::config::{LocalEngineConfig, ManagedLocalRuntimeConfig};
use crate::core_client::CoreStatus;
use crate::llm::{LocalEnginePhase, SLOW_PROBE_TIMEOUT_MS};
use std::path::PathBuf;

fn managed_config() -> LocalEngineConfig {
    LocalEngineConfig {
        model: Some("legacy-model".to_string()),
        managed_runtime: Some(ManagedLocalRuntimeConfig {
            kind: "hy-mt".to_string(),
            executable_path: r"D:\old\server.exe".to_string(),
            model_path: r"D:\old\model.gguf".to_string(),
            port: 11_436,
        }),
        ..LocalEngineConfig::default()
    }
}

fn core_status(installed: bool, ready: bool) -> CoreStatus {
    CoreStatus {
        installed,
        ready,
        cpu_locked: false,
        acceleration: None,
        model: "HY-MT1.5-1.8B-Q4_K_M".to_string(),
        version: "0.1.0".to_string(),
        storage_root: PathBuf::from(r"C:\core"),
        managed_config: None,
        install_paths: None,
    }
}

#[test]
fn moved_engine_folder_is_distinct_from_a_first_install() {
    let temp = std::env::temp_dir().join(format!("engine-move-{}", uuid::Uuid::new_v4()));
    let old = temp.join("foundry-cache");
    let manifest = crate::engine_manifest::EngineManifest::shipped().unwrap();
    let paths = crate::hy_mt_runtime::HyMtInstallPaths::from_cache_root(
        meowcal_core::storage::resolve_root("sub1", "production", Some(&old)).unwrap(),
        &manifest,
        manifest.runtime_for_current_arch().unwrap(),
    );
    for file in [&paths.executable, &paths.model, &paths.runtime_archive] {
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(file, b"fixture").unwrap();
    }
    let config = LocalEngineConfig {
        model: Some(manifest.model.id.clone()),
        managed_runtime: Some(paths.managed_config(&manifest)),
        engine_cache_root: Some(old.to_string_lossy().into_owned()),
        ..LocalEngineConfig::default()
    };
    std::fs::rename(&old, temp.join("moved")).unwrap();
    let missing = managed_snapshot(&config, core_status(false, false));
    std::fs::remove_dir_all(temp).unwrap();
    assert_eq!(
        serde_json::to_value(missing.phase).unwrap(),
        "folderMissing"
    );
}

#[test]
fn managed_snapshot_uses_core_as_the_status_authority() {
    let config = managed_config();
    let stopped = managed_snapshot(&config, core_status(true, false));
    assert_eq!(stopped.phase, LocalEnginePhase::NotRunning);
    assert!(stopped.cli_available);
    assert!(!stopped.service_running);
    assert!(stopped.service_url.is_none());
    assert_eq!(
        stopped.selected_model.as_deref(),
        Some("HY-MT1.5-1.8B-Q4_K_M")
    );

    let missing = managed_snapshot(&config, core_status(false, false));
    assert_eq!(missing.phase, LocalEnginePhase::NotInstalled);
    assert!(!missing.cli_available);
    assert!(missing.models.is_empty());
}

#[test]
fn only_a_ready_core_report_identifies_the_processor() {
    let config = managed_config();
    let mut status = core_status(true, true);
    assert_eq!(managed_snapshot(&config, status.clone()).acceleration, None);
    status.acceleration = Some("cpu".into());
    let ready = managed_snapshot(&config, status.clone());
    assert_eq!(ready.acceleration.as_deref(), Some("cpu"));
    let cached = busy_snapshot(&config, Some(status.clone()));
    assert_eq!(cached.acceleration, None);
    status.ready = false;
    assert_eq!(managed_snapshot(&config, status).acceleration, None);
}

#[test]
fn a_cpu_start_explains_whether_the_setting_or_a_gpu_failure_caused_it() {
    let _readiness = crate::core_client::tests::hold_readiness();
    let locked = CoreStatus {
        cpu_locked: true,
        ..core_status(true, true)
    };
    let requested = LocalEngineConfig {
        cpu_only: true,
        ..managed_config()
    };
    assert_eq!(
        managed_snapshot(&requested, locked.clone()).notes,
        "Translation is ready on CPU, as set in Settings."
    );
    assert_eq!(
        managed_snapshot(&managed_config(), locked).notes,
        "Translation is ready on CPU. GPU is disabled until the app exits."
    );
}

#[tokio::test]
async fn http_get_status_ignores_managed_runtime_config() {
    let status = get_status_http(managed_config()).await;
    assert_eq!(status.acceleration, None);
    assert_ne!(status.notes, "Translation runtime is missing.");
}

#[test]
fn steady_probe_timeout_clamps_like_both_adapters() {
    let slow = SLOW_PROBE_TIMEOUT_MS;
    let clamp = |timeout_ms: u64| timeout_ms.clamp(5_000, slow);
    assert_eq!(clamp(1_000), 5_000);
    assert_eq!(clamp(10_000), 10_000.min(slow));
    assert_eq!(clamp(u64::MAX), slow);
}

#[test]
fn busy_core_without_ready_evidence_does_not_request_preparation() {
    let snapshot = busy_snapshot(&managed_config(), Some(core_status(true, false)));
    assert_eq!(snapshot.phase, LocalEnginePhase::Busy);
    assert!(!snapshot.service_running);
    assert!(snapshot.models.is_empty());
    assert!(snapshot.selected_model.is_none());
    assert!(snapshot.service_url.is_none());
    assert_eq!(snapshot.configured_model.as_deref(), Some("legacy-model"));
}

#[test]
fn a_busy_ready_engine_keeps_its_last_confirmed_readiness() {
    let snapshot = busy_snapshot(&managed_config(), Some(core_status(true, true)));
    assert_eq!(snapshot.phase, LocalEnginePhase::Ready);
    assert!(snapshot.service_running);
    assert_eq!(
        busy_snapshot(&managed_config(), None).phase,
        LocalEnginePhase::Busy
    );
}
