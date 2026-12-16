// =============================================================================
// NAME_RENDERING.RS - background work for the session name table
// =============================================================================
// Two jobs run beside the live translation loop, never inside it:
//
// - Rendering: each name the table accepts is translated once, inside a
//   carrier sentence such as 「我叫X。」, so the engine's own rendering of the
//   name becomes the session's agreed one. A run waits for a short quiet
//   window after a new line, and a new line cancels a rendering in progress,
//   so the line on screen never queues behind it on the engine.
// - Cloud detection (optional): with the user's own key, batches of new lines
//   go to their provider, and the names it lists join the table once checked
//   against the lines that were sent.
//
// The renderer and the detector are narrow traits so every branch is a unit
// test instead of a live Windows session.
// =============================================================================

use super::TranslationManager;
use crate::config::{LocalEngineConfig, TranslationConfig};
use crate::llm::{LocalEngineBackend, TranslatorBackend};
use crate::name_cloud::{CloudDetector, CloudError, DetectionBatch};
use crate::names::{NameKind, SourceScript};
use crate::session_lifecycle::until_stopped;
use crate::sync_utils::lock_or_recover;
use async_trait::async_trait;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::sync::watch;
use tokio::time::Instant;
use tracing::{debug, info, warn};

/// Quiet time after a new line before names are rendered.
const RENDER_QUIET_MS: u64 = 700;
/// New lines per cloud request, and earlier lines sent with them.
const CLOUD_BATCH_LINES: usize = 4;
const CLOUD_CONTEXT_LINES: usize = 2;
/// Pause after the provider says it is busy or out of credit.
const CLOUD_LIMITED_PAUSE: Duration = Duration::from_secs(60);

/// What rendering one carrier sentence gave.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Rendered {
    Text(String),
    /// The engine answered with an error; the name stays out of hints.
    Failed,
    /// The engine is not ready; the name waits for a later run.
    NotReady,
}

#[async_trait]
pub(crate) trait NameRenderer: Send + Sync {
    async fn render(&self, text: &str, source: &str, target: &str) -> Rendered;
}

#[async_trait]
pub(crate) trait NameSource: Send + Sync {
    async fn detect(&self, batch: &DetectionBatch) -> Result<Vec<(String, NameKind)>, CloudError>;
}

#[async_trait]
impl NameSource for CloudDetector {
    async fn detect(&self, batch: &DetectionBatch) -> Result<Vec<(String, NameKind)>, CloudError> {
        CloudDetector::detect(self, batch).await
    }
}

/// Renders with the session's local engine, discovered once per worker.
pub(crate) struct LocalEngineRenderer {
    enabled: bool,
    config: LocalEngineConfig,
    backend: OnceLock<LocalEngineBackend>,
}

impl LocalEngineRenderer {
    pub(crate) fn new(config: &TranslationConfig) -> Self {
        Self {
            enabled: config.enable_local_engine,
            config: config.local_engine.clone(),
            backend: OnceLock::new(),
        }
    }
}

#[async_trait]
impl NameRenderer for LocalEngineRenderer {
    async fn render(&self, text: &str, source: &str, target: &str) -> Rendered {
        if !self.enabled {
            return Rendered::NotReady;
        }
        let backend = self.backend.get_or_init(|| {
            let backend = LocalEngineBackend::new(self.config.clone());
            backend.refresh_service_status();
            backend
        });
        if !backend.is_available() {
            backend.refresh_service_status();
            return Rendered::NotReady;
        }
        match backend.translate(text, source, target).await {
            Ok(out) if !out.trim().is_empty() => Rendered::Text(out),
            Ok(_) => Rendered::Failed,
            Err(error) => {
                debug!(%error, "Name rendering failed");
                Rendered::Failed
            }
        }
    }
}

#[derive(Default)]
struct CloudState {
    pending: Vec<String>,
    earlier: Vec<String>,
    in_flight: bool,
    stopped: bool,
    paused_until: Option<Instant>,
}

impl CloudState {
    /// The next batch to send, when one is full and the provider may be asked.
    fn take_batch(&mut self, script: SourceScript) -> Option<DetectionBatch> {
        let paused = self.paused_until.is_some_and(|at| Instant::now() < at);
        if self.stopped || paused || self.pending.len() < CLOUD_BATCH_LINES {
            return None;
        }
        let newest: Vec<String> = std::mem::take(&mut self.pending);
        let earlier = std::mem::replace(
            &mut self.earlier,
            newest[newest.len().saturating_sub(CLOUD_CONTEXT_LINES)..].to_vec(),
        );
        Some(DetectionBatch {
            source: script,
            newest,
            earlier,
        })
    }
}

/// The cloud detector and the lines waiting for it.
type CloudWork = (Arc<dyn NameSource>, Arc<Mutex<CloudState>>);

/// Whether cloud detection may still send. Read before every request, so
/// turning it off mid-session stops lines leaving the PC at once.
pub(crate) type CloudGate = Arc<dyn Fn() -> bool + Send + Sync>;

/// The name table's background work for one translation session.
pub(crate) struct NameWorker {
    manager: Arc<TranslationManager>,
    render: RenderLoop,
    cloud: Option<CloudWork>,
    gate: CloudGate,
    script: Option<SourceScript>,
}

impl NameWorker {
    pub(crate) fn new(
        manager: Arc<TranslationManager>,
        renderer: Arc<dyn NameRenderer>,
        cloud: Option<Arc<dyn NameSource>>,
        source_language: String,
        target_language: String,
    ) -> Self {
        let script = manager.names_source();
        let render = RenderLoop {
            manager: Arc::clone(&manager),
            renderer,
            lines: Arc::new(watch::channel(0).0),
            running: Arc::new(AtomicBool::new(false)),
            source: source_language,
            target: target_language,
        };
        Self {
            manager,
            render,
            cloud: cloud.map(|source| (source, Arc::new(Mutex::new(CloudState::default())))),
            gate: Arc::new(|| true),
            script,
        }
    }

    pub(crate) fn with_cloud_gate(mut self, gate: CloudGate) -> Self {
        self.gate = gate;
        self
    }

    /// Call after the manager recorded a new subtitle line.
    pub(crate) fn line_added(&self, line: &str, stop_rx: &watch::Receiver<bool>) {
        if self.script.is_none() {
            return;
        }
        self.render.lines.send_modify(|count| *count += 1);
        self.send_to_cloud(line, stop_rx.clone());
        self.render.schedule(stop_rx.clone());
    }

    fn send_to_cloud(&self, line: &str, mut stop_rx: watch::Receiver<bool>) {
        let (Some((source, state)), Some(script)) = (&self.cloud, self.script) else {
            return;
        };
        if !(self.gate)() {
            // Lines seen while it is off never go out, even if it comes back on.
            lock_or_recover(state).pending.clear();
            return;
        }
        let batch = {
            let mut state = lock_or_recover(state);
            state.pending.push(line.trim().to_string());
            let batch = if state.in_flight {
                None
            } else {
                state.take_batch(script)
            };
            let Some(batch) = batch else {
                // A long backlog while a request is out: keep only the newest.
                let excess = state.pending.len().saturating_sub(CLOUD_BATCH_LINES * 4);
                state.pending.drain(..excess);
                return;
            };
            state.in_flight = true;
            batch
        };
        let manager = Arc::clone(&self.manager);
        let render = self.render.clone();
        let source = Arc::clone(source);
        let state = Arc::clone(state);
        let gate = Arc::clone(&self.gate);
        tokio::spawn(async move {
            let mut batch = batch;
            loop {
                let result = until_stopped(source.detect(&batch), &mut stop_rx).await;
                let allowed = gate();
                let mut state = lock_or_recover(&state);
                match result {
                    None => {}
                    Some(Ok(names)) => {
                        let added = manager.add_detected_names(&names, &batch.seen());
                        debug!(found = names.len(), added, "Cloud name detection");
                        if added > 0 {
                            render.schedule(stop_rx.clone());
                        }
                    }
                    Some(Err(CloudError::Refused)) => {
                        state.stopped = true;
                        warn!("Cloud name detection stopped: the provider refused the key");
                    }
                    Some(Err(CloudError::Limited)) => {
                        state.paused_until = Some(Instant::now() + CLOUD_LIMITED_PAUSE);
                        info!("Cloud name detection paused: the provider is limiting requests");
                    }
                    Some(Err(CloudError::Failed(reason))) => {
                        debug!(%reason, "Cloud name detection batch failed");
                    }
                }
                // Lines that came in during the request go out next.
                let next = if *stop_rx.borrow() {
                    None
                } else if !allowed {
                    state.pending.clear();
                    None
                } else {
                    state.take_batch(script)
                };
                match next {
                    Some(next) => batch = next,
                    None => {
                        state.in_flight = false;
                        return;
                    }
                }
            }
        });
    }
}

/// The worker for a capture session: local rendering always, cloud detection
/// only when the user turned it on and a key is stored for the provider.
pub(crate) fn name_worker(
    manager: Arc<TranslationManager>,
    config: &TranslationConfig,
    source_language: &str,
    target_language: &str,
) -> NameWorker {
    let cloud = cloud_source(config).map(|d| Arc::new(d) as Arc<dyn NameSource>);
    NameWorker::new(
        manager,
        Arc::new(LocalEngineRenderer::new(config)),
        cloud,
        source_language.to_string(),
        target_language.to_string(),
    )
}

fn cloud_source(config: &TranslationConfig) -> Option<CloudDetector> {
    if !config.keep_names || !config.name_cloud.enabled {
        return None;
    }
    let Some(endpoint) = config.name_cloud.resolve() else {
        warn!("Cloud name detection off: the custom address is not allowed");
        return None;
    };
    let key = match crate::name_cloud::secret::load_key(&endpoint.key_slot) {
        Ok(Some(key)) => key,
        Ok(None) => {
            info!("Cloud name detection off: no key saved");
            return None;
        }
        Err(error) => {
            warn!(%error, "Cloud name detection off: the key could not be read");
            return None;
        }
    };
    let provider = endpoint.provider;
    match CloudDetector::new(endpoint, key) {
        Ok(detector) => {
            info!(provider, "Cloud name detection on");
            Some(detector)
        }
        Err(error) => {
            warn!(?error, "Cloud name detection off");
            None
        }
    }
}

#[path = "name_render_loop.rs"]
mod render_loop;
use render_loop::RenderLoop;

#[cfg(test)]
#[path = "name_rendering_tests.rs"]
mod tests;
