// Legacy Foundry CLI/probe orchestration used by engine_status profiles.

use super::EngineStatusSnapshot;
use crate::config::LocalEngineConfig;
use crate::llm::{
    LocalEngineBackend, LocalEnginePhase, TranslatorBackend, FAST_PROBE_TIMEOUT_MS,
    SLOW_PROBE_TIMEOUT_MS,
};
use tracing::{debug, info, warn};

pub(super) fn legacy_status_no_probe(config: LocalEngineConfig) -> EngineStatusSnapshot {
    let configured_model = config.model.clone();
    let backend = LocalEngineBackend::new(config);
    backend.refresh_service_status();
    let cli_available = LocalEngineBackend::is_cli_available();
    let service_url = LocalEngineBackend::get_service_url_from_cli();
    let service_running = service_url.is_some();
    let models = if service_running {
        LocalEngineBackend::get_cached_models_from_cli()
    } else {
        Vec::new()
    };
    let phase = backend.phase();

    EngineStatusSnapshot {
        acceleration: None,
        cli_available,
        service_running,
        service_url,
        models,
        configured_model,
        selected_model: backend.selected_model(),
        notes: backend.notes(),
        phase,
        probe: backend.probe_snapshot(),
    }
}

pub(super) async fn legacy_refresh(config: LocalEngineConfig) -> EngineStatusSnapshot {
    let configured_model = config.model.clone();
    let snapshot = tokio::task::spawn_blocking({
        let config = config.clone();
        move || legacy_blocking_snapshot(config, false)
    })
    .await;

    let (backend, cli_available, service_url, service_running, models, notes) = match snapshot {
        Ok(parts) => parts,
        Err(_) => {
            let backend = LocalEngineBackend::new(config);
            (
                backend,
                false,
                None,
                false,
                Vec::new(),
                "Engine refresh task failed".to_string(),
            )
        }
    };

    let phase = probe_phase_fast(&backend, service_running, &models).await;

    EngineStatusSnapshot {
        acceleration: None,
        cli_available,
        service_running,
        service_url,
        models,
        configured_model,
        selected_model: backend.selected_model(),
        notes,
        phase,
        probe: backend.probe_snapshot(),
    }
}

pub(super) async fn legacy_prepare(config: LocalEngineConfig) -> EngineStatusSnapshot {
    let configured_model = config.model.clone();
    let snapshot = tokio::task::spawn_blocking({
        let config = config.clone();
        move || legacy_blocking_snapshot(config, true)
    })
    .await;

    let (backend, cli_available, service_url, service_running, models, mut notes) = match snapshot {
        Ok(parts) => parts,
        Err(_) => {
            let backend = LocalEngineBackend::new(config);
            (
                backend,
                false,
                None,
                false,
                Vec::new(),
                "Engine prepare task failed".to_string(),
            )
        }
    };

    let phase = if service_running && !models.is_empty() {
        info!(
            "Starting Foundry Local warmup probe ({}ms timeout)",
            SLOW_PROBE_TIMEOUT_MS
        );
        match backend.probe_chat_completions(SLOW_PROBE_TIMEOUT_MS).await {
            Ok(true) => {
                info!("Foundry Local warmup probe succeeded");
                LocalEnginePhase::Ready
            }
            Ok(false) => {
                info!("Foundry Local warmup probe timed out (model still warming up)");
                LocalEnginePhase::Preparing
            }
            Err(e) => {
                warn!("Foundry Local warmup probe failed: {e}");
                notes = format!("{notes} Probe error: {e}");
                LocalEnginePhase::Error
            }
        }
    } else {
        backend.phase()
    };

    EngineStatusSnapshot {
        acceleration: None,
        cli_available,
        service_running,
        service_url,
        models,
        configured_model,
        selected_model: backend.selected_model(),
        notes,
        phase,
        probe: backend.probe_snapshot(),
    }
}

fn legacy_blocking_snapshot(
    config: LocalEngineConfig,
    ensure_running: bool,
) -> (
    LocalEngineBackend,
    bool,
    Option<String>,
    bool,
    Vec<String>,
    String,
) {
    let backend = LocalEngineBackend::new(config);
    if ensure_running {
        backend.ensure_service_running();
    } else {
        backend.refresh_service_status();
    }
    let cli_available = LocalEngineBackend::is_cli_available();
    let service_url = LocalEngineBackend::get_service_url_from_cli();
    let service_running = service_url.is_some();
    let models = if service_running {
        LocalEngineBackend::get_cached_models_from_cli()
    } else {
        Vec::new()
    };
    let notes = backend.notes();
    (
        backend,
        cli_available,
        service_url,
        service_running,
        models,
        notes,
    )
}

async fn probe_phase_fast(
    backend: &LocalEngineBackend,
    service_running: bool,
    models: &[String],
) -> LocalEnginePhase {
    if service_running && !models.is_empty() {
        if backend.is_probe_cache_valid() {
            debug!("Foundry Local probe cache valid, returning ready");
            LocalEnginePhase::Ready
        } else {
            debug!(
                "Running fast Foundry Local probe ({}ms timeout)",
                FAST_PROBE_TIMEOUT_MS
            );
            match backend.probe_chat_completions(FAST_PROBE_TIMEOUT_MS).await {
                Ok(true) => {
                    info!("Foundry Local fast probe succeeded");
                    LocalEnginePhase::Ready
                }
                Ok(false) => {
                    info!("Foundry Local fast probe timed out (model preparing)");
                    LocalEnginePhase::Preparing
                }
                Err(e) => {
                    warn!("Foundry Local fast probe failed: {e}");
                    LocalEnginePhase::Error
                }
            }
        }
    } else {
        backend.phase()
    }
}
