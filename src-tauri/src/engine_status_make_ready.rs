// The browser development profile keeps its legacy Foundry CLI flow.

use super::EngineStatusSnapshot;
use crate::config::LocalEngineConfig;
use crate::llm::{
    LocalEngineBackend, LocalEnginePhase, TranslatorBackend, FAST_PROBE_TIMEOUT_MS,
    SLOW_PROBE_TIMEOUT_MS,
};
use std::time::{Duration, Instant};

pub(super) async fn make_ready_legacy_http(config: LocalEngineConfig) -> EngineStatusSnapshot {
    let configured_model = config.model.clone();
    let configured_timeout_ms = config.timeout_ms as u64;
    let steady_probe_timeout_ms = configured_timeout_ms.clamp(5_000, SLOW_PROBE_TIMEOUT_MS);

    let (backend, cli_available, mut service_url, mut service_running, mut models, mut notes) =
        match tokio::task::spawn_blocking({
            let config = config.clone();
            move || {
                let backend = LocalEngineBackend::new(config);
                let cli_available = LocalEngineBackend::is_cli_available();
                if cli_available {
                    backend.ensure_service_running();
                }
                backend.refresh_service_status();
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
        })
        .await
        {
            Ok(parts) => parts,
            Err(_) => {
                let backend = LocalEngineBackend::new(config);
                (
                    backend,
                    false,
                    None,
                    false,
                    Vec::new(),
                    "Engine make-ready task failed".to_string(),
                )
            }
        };

    if !cli_available || !service_running || models.is_empty() {
        let phase = backend.phase();
        return EngineStatusSnapshot {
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
        };
    }

    let started = Instant::now();
    let max_total = Duration::from_secs(90);
    let mut attempt = 0usize;
    let mut phase = LocalEnginePhase::Preparing;
    let mut last_error: Option<String> = None;

    while started.elapsed() < max_total {
        attempt += 1;
        let timeout_ms = if attempt == 1 {
            SLOW_PROBE_TIMEOUT_MS
        } else {
            steady_probe_timeout_ms.max(FAST_PROBE_TIMEOUT_MS)
        };

        match backend.probe_chat_completions(timeout_ms).await {
            Ok(true) => {
                phase = LocalEnginePhase::Ready;
                last_error = None;
                break;
            }
            Ok(false) => {
                phase = LocalEnginePhase::Preparing;
            }
            Err(e) => {
                phase = LocalEnginePhase::Error;
                last_error = Some(e.to_string());
            }
        }

        backend.refresh_service_status();
        service_url = LocalEngineBackend::get_service_url_from_cli();
        service_running = service_url.is_some();
        models = if service_running {
            LocalEngineBackend::get_cached_models_from_cli()
        } else {
            Vec::new()
        };

        if !service_running {
            phase = LocalEnginePhase::NotRunning;
            break;
        }

        tokio::time::sleep(Duration::from_millis(1500)).await;
    }

    if phase != LocalEnginePhase::Ready {
        if let Some(err) = last_error {
            notes = format!("{notes} Last error: {err}");
        } else {
            notes = format!("{notes} Still warming up. Try again shortly.");
        }
    }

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
