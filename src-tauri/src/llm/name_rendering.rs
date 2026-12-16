// =============================================================================
// NAME_RENDERING.RS - background work for the session name table
// =============================================================================
// Two jobs run beside the live translation loop, never inside it:
//
// - Rendering: each name the table accepts is translated once, inside a
//   carrier sentence such as 「我叫X。」, so the engine's own rendering of the
//   name becomes the session's agreed one. A run waits for a short quiet
//   window after a new line, so it does not compete with the line on screen.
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
use crate::session_lifecycle::{sleep_until_stopped, until_stopped};
use crate::sync_utils::lock_or_recover;
use async_trait::async_trait;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::sync::watch;
use tokio::time::Instant;
use tracing::{debug, info, warn};

/// Quiet time after a new line before names are rendered.
const RENDER_QUIET_MS: u64 = 700;
/// Most names rendered in one quiet window.
const RENDERS_PER_RUN: usize = 3;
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

/// Releases a flag however the spawned task ends, panics included.
struct FlagGuard(Arc<AtomicBool>);

impl Drop for FlagGuard {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// The cloud detector and the lines waiting for it.
type CloudWork = (Arc<dyn NameSource>, Arc<Mutex<CloudState>>);

/// The name table's background work for one translation session.
pub(crate) struct NameWorker {
    manager: Arc<TranslationManager>,
    renderer: Arc<dyn NameRenderer>,
    source_language: String,
    target_language: String,
    generation: Arc<AtomicU64>,
    rendering: Arc<AtomicBool>,
    cloud: Option<CloudWork>,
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
        Self {
            manager,
            renderer,
            source_language,
            target_language,
            generation: Arc::new(AtomicU64::new(0)),
            rendering: Arc::new(AtomicBool::new(false)),
            cloud: cloud.map(|source| (source, Arc::new(Mutex::new(CloudState::default())))),
            script,
        }
    }

    /// Call after the manager recorded a new subtitle line.
    pub(crate) fn line_added(&self, line: &str, stop_rx: &watch::Receiver<bool>) {
        if self.script.is_none() {
            return;
        }
        self.generation.fetch_add(1, Ordering::SeqCst);
        self.send_to_cloud(line, stop_rx.clone());
        self.schedule_render(stop_rx.clone());
    }

    fn schedule_render(&self, mut stop_rx: watch::Receiver<bool>) {
        if self.rendering.swap(true, Ordering::SeqCst) {
            return;
        }
        let manager = Arc::clone(&self.manager);
        let renderer = Arc::clone(&self.renderer);
        let generation = Arc::clone(&self.generation);
        let guard = FlagGuard(Arc::clone(&self.rendering));
        let (source, target) = (self.source_language.clone(), self.target_language.clone());
        tokio::spawn(async move {
            let _guard = guard;
            'run: loop {
                // Wait until no new line has arrived for a quiet window.
                let mut seen = generation.load(Ordering::SeqCst);
                loop {
                    sleep_until_stopped(Duration::from_millis(RENDER_QUIET_MS), &mut stop_rx).await;
                    if *stop_rx.borrow() {
                        return;
                    }
                    let now = generation.load(Ordering::SeqCst);
                    if now == seen {
                        break;
                    }
                    seen = now;
                }
                for _ in 0..RENDERS_PER_RUN {
                    let Some(job) = manager.next_name_render() else {
                        return;
                    };
                    let render = renderer.render(&job.text, &source, &target);
                    let Some(result) = until_stopped(render, &mut stop_rx).await else {
                        manager.requeue_name_render(&job.surface);
                        return;
                    };
                    match result {
                        Rendered::Text(out) => manager.finish_name_render(&job.surface, Some(&out)),
                        Rendered::Failed => manager.finish_name_render(&job.surface, None),
                        Rendered::NotReady => {
                            manager.requeue_name_render(&job.surface);
                            return;
                        }
                    }
                    if generation.load(Ordering::SeqCst) != seen {
                        continue 'run;
                    }
                }
            }
        });
    }

    fn send_to_cloud(&self, line: &str, mut stop_rx: watch::Receiver<bool>) {
        let (Some((source, state)), Some(script)) = (&self.cloud, self.script) else {
            return;
        };
        let batch = {
            let mut state = lock_or_recover(state);
            state.pending.push(line.trim().to_string());
            let paused = state.paused_until.is_some_and(|at| Instant::now() < at);
            if state.stopped || state.in_flight || paused || state.pending.len() < CLOUD_BATCH_LINES
            {
                // A long backlog while a request is out: keep only the newest.
                let excess = state.pending.len().saturating_sub(CLOUD_BATCH_LINES * 4);
                state.pending.drain(..excess);
                return;
            }
            state.in_flight = true;
            let newest: Vec<String> = std::mem::take(&mut state.pending);
            let earlier = std::mem::replace(
                &mut state.earlier,
                newest[newest.len().saturating_sub(CLOUD_CONTEXT_LINES)..].to_vec(),
            );
            DetectionBatch {
                source: script,
                newest,
                earlier,
            }
        };
        let manager = Arc::clone(&self.manager);
        let source = Arc::clone(source);
        let state = Arc::clone(state);
        tokio::spawn(async move {
            let result = until_stopped(source.detect(&batch), &mut stop_rx).await;
            let mut state = lock_or_recover(&state);
            state.in_flight = false;
            match result {
                None => {}
                Some(Ok(names)) => {
                    let added = manager.add_detected_names(&names, &batch.seen());
                    debug!(found = names.len(), added, "Cloud name detection");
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
    let key = match crate::name_cloud::secret::load_key(endpoint.provider) {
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

#[cfg(test)]
#[path = "name_rendering_tests.rs"]
mod tests;
