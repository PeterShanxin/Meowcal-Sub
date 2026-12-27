// =============================================================================
// ENGINE_STATUS.RS - Engine readiness orchestration (#32 Wave 1)
// =============================================================================
// Owns status / refresh / prepare / make-ready orchestration for the local
// translation engine. Adapters map EngineStatusSnapshot to IPC and HTTP status
// DTOs and must keep documented Tauri↔HTTP differences (see
// docs/superpowers/specs/2026-08-10-32-engine-status-wave1-design.md).
// =============================================================================

#[path = "engine_status_legacy.rs"]
mod engine_status_legacy;
#[path = "engine_status_make_ready.rs"]
mod engine_status_make_ready;

use crate::config::LocalEngineConfig;
use crate::llm::{LocalEnginePhase, LocalEngineProbeSnapshot};
use engine_status_legacy::{legacy_prepare, legacy_refresh, legacy_status_no_probe};
use engine_status_make_ready::make_ready_legacy_http;

/// Domain snapshot of engine readiness. Not a public IPC/HTTP wire DTO.
#[derive(Debug, Clone)]
pub struct EngineStatusSnapshot {
    pub cli_available: bool,
    pub service_running: bool,
    pub acceleration: Option<String>,
    pub service_url: Option<String>,
    pub models: Vec<String>,
    pub configured_model: Option<String>,
    pub selected_model: Option<String>,
    pub notes: String,
    pub phase: LocalEnginePhase,
    pub probe: Option<LocalEngineProbeSnapshot>,
}

// ---------------------------------------------------------------------------
// Tauri profile (managed branch enabled; hard join errors)
// ---------------------------------------------------------------------------

pub async fn get_status_tauri(config: LocalEngineConfig) -> Result<EngineStatusSnapshot, String> {
    managed_status(&config, false, None).await
}

pub async fn refresh_status_tauri(
    config: LocalEngineConfig,
) -> Result<EngineStatusSnapshot, String> {
    managed_status(&config, false, None).await
}

pub async fn prepare_tauri(config: LocalEngineConfig) -> Result<EngineStatusSnapshot, String> {
    managed_status(&config, true, None).await
}

/// `progress` receives Core's readiness messages, such as the Automatic trial in progress.
pub async fn make_ready_tauri(
    config: LocalEngineConfig,
    progress: crate::core_client::Progress,
) -> Result<EngineStatusSnapshot, String> {
    managed_status(&config, true, Some(progress)).await
}

// ---------------------------------------------------------------------------
// HTTP profile (no managed branch; soft join fallback)
// ---------------------------------------------------------------------------

pub async fn get_status_http(config: LocalEngineConfig) -> EngineStatusSnapshot {
    // Intentionally no managed_runtime branch — preserves current HTTP behavior.
    legacy_status_no_probe(config)
}

pub async fn refresh_status_http(config: LocalEngineConfig) -> EngineStatusSnapshot {
    legacy_refresh(config).await
}

pub async fn prepare_http(config: LocalEngineConfig) -> EngineStatusSnapshot {
    legacy_prepare(config).await
}

pub async fn make_ready_http(config: LocalEngineConfig) -> EngineStatusSnapshot {
    make_ready_legacy_http(config).await
}

// ---------------------------------------------------------------------------
// Managed runtime (Tauri path only today)
// ---------------------------------------------------------------------------

async fn managed_status(
    config: &LocalEngineConfig,
    start_if_needed: bool,
    progress: Option<crate::core_client::Progress>,
) -> Result<EngineStatusSnapshot, String> {
    if crate::core_client::recovering() {
        return Ok(busy_snapshot(config, None));
    }
    let status = if start_if_needed {
        crate::core_client::ready(crate::core_client::READY_TIMEOUT, progress).await?
    } else {
        match crate::core_client::status_if_idle().await? {
            crate::core_client::StatusPoll::Status(status) => *status,
            crate::core_client::StatusPoll::Busy => {
                return Ok(busy_snapshot(config, crate::core_client::cached_status()));
            }
        }
    };
    if !status.installed && config.managed_runtime.is_some() {
        let config = config.clone();
        return tokio::task::spawn_blocking(move || managed_snapshot(&config, status))
            .await
            .map_err(|error| format!("CORE_TASK_FAILED: {error}"));
    }
    Ok(managed_snapshot(config, status))
}

fn busy_snapshot(
    config: &LocalEngineConfig,
    cached: Option<crate::core_client::CoreStatus>,
) -> EngineStatusSnapshot {
    if let Some(mut status) = cached.filter(|status| status.ready) {
        // Cached readiness cannot confirm the processor after a restart.
        status.acceleration = None;
        return managed_snapshot(config, status);
    }
    EngineStatusSnapshot {
        cli_available: config.managed_runtime.is_some(),
        service_running: false,
        acceleration: None,
        service_url: None,
        models: Vec::new(),
        configured_model: config.model.clone(),
        selected_model: None,
        notes: if crate::core_client::recovering() {
            "Translation engine is recovering. Please wait."
        } else {
            "Local translation engine is busy. Please wait for the current operation."
        }
        .to_string(),
        phase: LocalEnginePhase::Busy,
        probe: None,
    }
}

fn managed_snapshot(
    config: &LocalEngineConfig,
    status: crate::core_client::CoreStatus,
) -> EngineStatusSnapshot {
    let phase = if status.ready {
        LocalEnginePhase::Ready
    } else if status.installed {
        LocalEnginePhase::NotRunning
    } else if crate::engine_recovery::folder_missing(config) {
        LocalEnginePhase::FolderMissing
    } else {
        LocalEnginePhase::NotInstalled
    };
    let notes = if crate::core_client::recovery_failed() {
        "Engine recovery failed. Translation retries it shortly.".to_string()
    } else if status.ready && config.cpu_only {
        "Translation is ready on CPU, as set in Settings.".to_string()
    } else if status.ready && status.cpu_locked {
        "Translation is ready on CPU. GPU is disabled until the app exits.".to_string()
    } else {
        match phase {
            LocalEnginePhase::Ready => "Local Translation Engine is ready.".to_string(),
            LocalEnginePhase::NotInstalled => "Translation runtime is missing.".to_string(),
            LocalEnginePhase::FolderMissing => "Engine folder not found.".to_string(),
            LocalEnginePhase::NotRunning => {
                "Translation engine is installed but stopped.".to_string()
            }
            _ => "Local Translation Engine is configured.".to_string(),
        }
    };

    EngineStatusSnapshot {
        cli_available: status.installed,
        service_running: status.ready,
        acceleration: if status.ready {
            status.acceleration
        } else {
            None
        },
        service_url: None,
        models: status
            .installed
            .then_some(status.model.clone())
            .into_iter()
            .collect(),
        configured_model: config.model.clone(),
        selected_model: status.installed.then_some(status.model),
        notes,
        phase,
        probe: None,
    }
}

#[cfg(test)]
#[path = "engine_status_tests.rs"]
mod tests;
