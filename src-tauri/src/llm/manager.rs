// =============================================================================
// MANAGER.RS - Translation Backend Selection + Fallback
// =============================================================================

use super::context_leakage::RecentTranslations;
use super::translation_attempt::{AttemptBudget, AttemptPolicy};
use super::translation_planner::{ContextTier, TieredOutcome, TieredPlan, TranslationPlanner};
use crate::config::TranslationConfig;
use crate::llm::{
    BackendId, BackendInfo, LocalEngineBackend, MockBackend, ReadyState, TranslationDiagnostics,
    TranslationDiagnosticsState, TranslationDisplayState, TranslationOutcome, TranslatorBackend,
};
use crate::names::{NameKind, NameTable, RenderJob, SourceScript};
use crate::sync_utils::lock_or_recover;
use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::AppHandle;
use tokio::time::{timeout, Duration};
use tracing::{debug, info, warn};

const DEFAULT_BACKEND_TIMEOUT_MS: u64 = 2500;

use crate::pipeline_deadline::backend_budget;

const MAX_TRANSLATION_INPUT_CHARS: usize = 2000;
const LOCAL_ENGINE_TRANSIENT_MAX_RETRIES: usize = 2;
const LOCAL_ENGINE_TRANSIENT_RETRY_DELAY_MS: u64 = 600;

// Context-tier progression (degradation on timeout, effective tier
// persistence) lives in `llm/translation_planner.rs`; this module owns the
// tier store, the session name table, backend fallback, and display mapping.

/// Manages available translation backends and fallback selection
pub struct TranslationManager {
    config: TranslationConfig,
    backends: Vec<Box<dyn TranslatorBackend>>,
    diagnostics: Arc<Mutex<TranslationDiagnosticsState>>,
    backend_timeout_ms: u64,
    /// Session name table; `None` while names are off or the language pair
    /// is not Chinese and English.
    names: Mutex<Option<NameTable>>,
    /// Effective hint tier for local engine requests.
    /// Stored as u8 for atomic operations, use ContextTier::from_u8() to read.
    context_tier: AtomicU8,
    recent_translations: Arc<Mutex<RecentTranslations>>,
    /// When the last subtitle line was recorded; a long gap clears the replay
    /// evidence in `recent_translations`.
    last_line_at: Mutex<Option<Instant>>,
}

fn names_enabled(config: &TranslationConfig) -> bool {
    config.keep_names
}

fn initial_tier(config: &TranslationConfig) -> ContextTier {
    if names_enabled(config) {
        ContextTier::Full
    } else {
        ContextTier::None
    }
}

impl TranslationManager {
    /// Create a new manager with the configured backends
    pub fn new(
        config: TranslationConfig,
        _app: AppHandle,
        diagnostics: Arc<Mutex<TranslationDiagnosticsState>>,
    ) -> Self {
        // Fallback order: local engine -> Mock (pass-through)
        let backends: Vec<Box<dyn TranslatorBackend>> = vec![
            Box::new(LocalEngineBackend::new(config.local_engine.clone())),
            Box::new(MockBackend::new()),
        ];

        Self::assemble(config, backends, diagnostics, DEFAULT_BACKEND_TIMEOUT_MS)
    }

    fn assemble(
        config: TranslationConfig,
        backends: Vec<Box<dyn TranslatorBackend>>,
        diagnostics: Arc<Mutex<TranslationDiagnosticsState>>,
        backend_timeout_ms: u64,
    ) -> Self {
        let context_tier = initial_tier(&config);
        Self {
            config,
            backends,
            diagnostics,
            backend_timeout_ms,
            names: Mutex::new(None),
            context_tier: AtomicU8::new(context_tier as u8),
            recent_translations: Arc::new(Mutex::new(RecentTranslations::default())),
            last_line_at: Mutex::new(None),
        }
    }

    #[cfg(test)]
    pub fn with_backends(
        config: TranslationConfig,
        backends: Vec<Box<dyn TranslatorBackend>>,
        diagnostics: Arc<Mutex<TranslationDiagnosticsState>>,
        backend_timeout_ms: u64,
    ) -> Self {
        Self::assemble(config, backends, diagnostics, backend_timeout_ms)
    }

    /// List backend status for UI/diagnostics
    pub fn list_backends(&self) -> Vec<BackendInfo> {
        self.backends
            .iter()
            .map(|backend| {
                let enabled = self.is_enabled(backend.id());
                let ready_state = if enabled {
                    backend.ready_state()
                } else {
                    ReadyState::NotSupported
                };
                let available = enabled && backend.is_available();
                let mut notes = backend.notes();

                if !enabled {
                    notes = if notes.is_empty() {
                        "Disabled by config".to_string()
                    } else {
                        format!("Disabled by config. {}", notes)
                    };
                }

                // Add phase for the local engine (fast check, no probe)
                let phase = if backend.id() == BackendId::LocalEngine && enabled {
                    // Safe downcast to get phase - we know it's a LocalEngineBackend
                    // Use phase() which doesn't perform a network probe
                    let local_engine = LocalEngineBackend::new(self.config.local_engine.clone());
                    local_engine.refresh_service_status();
                    Some(local_engine.phase())
                } else {
                    None
                };

                BackendInfo {
                    id: backend.id(),
                    name: backend.name().to_string(),
                    available,
                    ready_state,
                    notes,
                    phase,
                }
            })
            .collect()
    }

    /// Record a line the pipeline gave up on before any backend answered.
    ///
    /// Every other diagnostics write happens inside the backend future, so
    /// dropping that future at the deadline skipped all of them. `last_error`
    /// and `last_latency` are last-write-wins, so a run of abandoned lines left
    /// the last *successful* line's latency standing and no error at all - the
    /// overlay saying the engine is behind while the panel showed it healthy.
    ///
    /// Attributed to the local engine because that is the call that was holding
    /// the slot, and the only one whose speed the viewer can act on.
    pub fn record_abandoned(&self, waited_ms: u128) {
        let backend = if self.config.enable_local_engine {
            BackendId::LocalEngine
        } else {
            BackendId::Mock
        };
        lock_or_recover(&self.diagnostics).record_error(
            backend,
            "abandoned_deadline",
            Some(waited_ms),
        );
    }

    /// Return diagnostics snapshot for frontend.
    pub fn diagnostics_snapshot(&self) -> TranslationDiagnostics {
        let backends = self.list_backends();
        let (last_error_by_backend, last_latency_by_backend) =
            lock_or_recover(&self.diagnostics).snapshot();

        TranslationDiagnostics {
            backends,
            last_error_by_backend,
            last_latency_by_backend,
        }
    }

    /// Translate with fallback chain
    pub async fn translate_with_fallback(
        &self,
        text: &str,
        source_language: &str,
        target_language: &str,
    ) -> TranslationOutcome {
        self.translate_with_context(text, source_language, target_language, None)
            .await
    }

    /// Translate with fallback chain, optionally applying LLM context
    pub async fn translate_with_context(
        &self,
        text: &str,
        source_language: &str,
        target_language: &str,
        context_prompt: Option<&str>,
    ) -> TranslationOutcome {
        if text.trim().is_empty() {
            return TranslationOutcome {
                translated: String::new(),
                backend_used: BackendId::Mock,
                warnings: Vec::new(),
                display_state: TranslationDisplayState::SourceOnly,
            };
        }

        let context_prompt = if names_enabled(&self.config) {
            context_prompt.filter(|ctx| !ctx.trim().is_empty())
        } else {
            None
        };

        let input_chars = text.chars().count();
        if input_chars > MAX_TRANSLATION_INPUT_CHARS {
            let warning = format!("input_too_long: max {} chars", MAX_TRANSLATION_INPUT_CHARS);
            self.diagnostics
                .lock()
                .unwrap()
                .record_error(BackendId::Mock, "input_too_long", None);
            return TranslationOutcome {
                translated: text.to_string(),
                backend_used: BackendId::Mock,
                warnings: vec![warning],
                display_state: TranslationDisplayState::SourceOnly,
            };
        }

        let mut warnings = Vec::new();
        let mut order = self.ordered_backend_ids();

        // Remove duplicates while preserving order
        let mut seen = Vec::new();
        order.retain(|id| {
            if seen.contains(id) {
                false
            } else {
                seen.push(*id);
                true
            }
        });

        for id in order {
            if !self.is_enabled(id) {
                warnings.push(format!("{}: disabled", id.as_str()));
                lock_or_recover(&self.diagnostics).record_error(id, "disabled", None);
                debug!(
                    backend_id = id.as_str(),
                    error_code = "disabled",
                    "Translation backend skipped"
                );
                continue;
            }

            let backend = match self.backend_by_id(id) {
                Some(b) => b,
                None => {
                    warnings.push(format!("{}: backend_not_registered", id.as_str()));
                    lock_or_recover(&self.diagnostics).record_error(
                        id,
                        "backend_not_registered",
                        None,
                    );
                    continue;
                }
            };

            if !backend.is_available() {
                warnings.push(format!("{}: not_available", id.as_str()));
                self.diagnostics
                    .lock()
                    .unwrap()
                    .record_error(id, "not_available", None);
                debug!(
                    backend_id = id.as_str(),
                    ready_state = ?backend.ready_state(),
                    error_code = "not_available",
                    "Translation backend skipped"
                );
                continue;
            }

            let ready_state = backend.ready_state();
            if ready_state != ReadyState::Ready {
                let code = match ready_state {
                    ReadyState::Recovering => "engine_recovering",
                    ReadyState::RecoveryFailed => "engine_recovery_failed",
                    _ => "not_ready",
                };
                warnings.push(format!("{}: {code}", id.as_str()));
                self.diagnostics
                    .lock()
                    .unwrap()
                    .record_error(id, code, None);
                debug!(
                    backend_id = id.as_str(),
                    ready_state = ?ready_state,
                    error_code = code,
                    "Translation backend skipped"
                );
                continue;
            }

            let started = Instant::now();
            let timeout_ms = self.timeout_ms_for_backend(id);
            let total_timeout = Duration::from_millis(timeout_ms).min(backend_budget());
            if id == BackendId::LocalEngine {
                // Core drains an active request after its caller times out. On CPU,
                // give generation the remaining budget before abandoning its answer.
                let cap_ms = if super::core_translation::runs_on_cpu(&self.config.local_engine) {
                    timeout_ms
                } else {
                    DEFAULT_BACKEND_TIMEOUT_MS
                };
                let attempt_policy = AttemptPolicy {
                    max_attempts: 1 + LOCAL_ENGINE_TRANSIENT_MAX_RETRIES,
                    retry_delay_ms: LOCAL_ENGINE_TRANSIENT_RETRY_DELAY_MS,
                    contexted_attempt_cap_ms: cap_ms,
                    uncontexted_attempt_cap_ms: cap_ms,
                    prompt_max_context_chars: self.config.prompt_max_context_chars,
                    prompt_max_source_chars: self.config.prompt_max_source_chars,
                    eligibility: self.config.eligibility(),
                };
                if let Some(outcome) = self
                    .try_local_engine_with_context(
                        backend,
                        text,
                        source_language,
                        target_language,
                        context_prompt,
                        ready_state,
                        total_timeout,
                        attempt_policy,
                        &mut warnings,
                    )
                    .await
                {
                    return outcome;
                }
                continue;
            }

            // Default behavior for non-context backends.
            let remaining = total_timeout.saturating_sub(started.elapsed());
            if remaining.is_zero() {
                let latency_ms = started.elapsed().as_millis();
                let error_code = "timeout";
                self.diagnostics
                    .lock()
                    .unwrap()
                    .record_error(id, error_code, Some(latency_ms));
                warn!(
                    backend_id = id.as_str(),
                    ready_state = ?ready_state,
                    latency_ms,
                    error_code,
                    "Translation backend timed out"
                );
                warnings.push(format!("{}: timeout", id.as_str()));
                continue;
            }

            let result = timeout(
                remaining,
                backend.translate(text, source_language, target_language),
            )
            .await;
            let latency_ms = started.elapsed().as_millis();

            match result {
                Ok(Ok(translated)) => {
                    self.diagnostics
                        .lock()
                        .unwrap()
                        .record_success(id, latency_ms);
                    info!(
                        backend_id = id.as_str(),
                        ready_state = ?ready_state,
                        latency_ms,
                        error_code = "",
                        "Translation backend used"
                    );
                    let display_state = if id == BackendId::Mock {
                        super::display_state::after_fallback(&warnings)
                    } else {
                        TranslationDisplayState::Translated
                    };
                    return TranslationOutcome {
                        translated,
                        backend_used: id,
                        warnings,
                        display_state,
                    };
                }
                Ok(Err(err)) => {
                    self.diagnostics
                        .lock()
                        .unwrap()
                        .record_error(id, err.code(), Some(latency_ms));
                    warn!(
                        backend_id = id.as_str(),
                        ready_state = ?ready_state,
                        latency_ms,
                        error_code = err.code(),
                        "Translation backend failed: {}",
                        err
                    );
                    warnings.push(format!("{}: {}", id.as_str(), err));
                }
                Err(_) => {
                    let error_code = "timeout";
                    self.diagnostics
                        .lock()
                        .unwrap()
                        .record_error(id, error_code, Some(latency_ms));
                    warn!(
                        backend_id = id.as_str(),
                        ready_state = ?ready_state,
                        latency_ms,
                        error_code,
                        "Translation backend timed out"
                    );
                    warnings.push(format!("{}: timeout", id.as_str()));
                }
            }
        }

        if self.config.allow_mock_fallback {
            if let Some(mock) = self.backend_by_id(BackendId::Mock) {
                match mock.translate(text, source_language, target_language).await {
                    Ok(translated) => {
                        self.diagnostics
                            .lock()
                            .unwrap()
                            .record_success(BackendId::Mock, 0);
                        warnings.push("mock: fallback used".to_string());
                        let display_state = super::display_state::after_fallback(&warnings);
                        return TranslationOutcome {
                            translated,
                            backend_used: BackendId::Mock,
                            warnings,
                            display_state,
                        };
                    }
                    Err(err) => {
                        lock_or_recover(&self.diagnostics).record_error(
                            BackendId::Mock,
                            err.code(),
                            None,
                        );
                        warnings.push(format!("mock: {}", err));
                    }
                }
            }
        }

        // Last resort: passthrough to keep the app responsive
        warnings.push("no translation backend available".to_string());
        lock_or_recover(&self.diagnostics).record_error(
            BackendId::Mock,
            "no_backend_available",
            None,
        );
        let display_state = super::display_state::after_fallback(&warnings);
        TranslationOutcome {
            translated: text.to_string(),
            backend_used: BackendId::Mock,
            warnings,
            display_state,
        }
    }

    /// Starts the session name table for this language pair. It stays off
    /// when the setting is off or the pair is not Chinese and English.
    pub fn begin_names(&self, source_language: &str, target_language: &str) {
        let table = names_enabled(&self.config)
            .then(|| NameTable::for_pair(source_language, target_language))
            .flatten();
        if table.is_none() && names_enabled(&self.config) {
            debug!(
                source_language,
                target_language, "Name table off for this language pair"
            );
        }
        *lock_or_recover(&self.names) = table;
    }

    /// Records one captured subtitle line. Returns true when it was a new line
    /// for the name table (repeats of a line still on screen are skipped).
    pub fn record_ocr_line(&self, source_text: &str) -> bool {
        let now = Instant::now();
        let reset_gap = Duration::from_millis(self.config.context_reset_gap_ms as u64);
        let mut last = lock_or_recover(&self.last_line_at);
        if !reset_gap.is_zero() && last.is_some_and(|at| now.duration_since(at) > reset_gap) {
            lock_or_recover(&self.recent_translations).clear();
        }
        *last = Some(now);
        drop(last);
        lock_or_recover(&self.names)
            .as_mut()
            .is_some_and(|table| table.observe(source_text))
    }

    /// Name hints for this line, as the translation prompt's reference block.
    pub fn get_context_prompt(&self, source_text: &str) -> Option<String> {
        if ContextTier::from_u8(self.context_tier.load(Ordering::SeqCst)) == ContextTier::None {
            return None;
        }
        lock_or_recover(&self.names)
            .as_ref()
            .and_then(|table| table.hints_for(source_text))
    }

    /// The next name waiting for its one rendering.
    pub(crate) fn next_name_render(&self) -> Option<RenderJob> {
        lock_or_recover(&self.names).as_mut()?.next_render()
    }

    /// Stores a name's rendering; `None` leaves the name out of hints.
    pub(crate) fn finish_name_render(&self, surface: &str, output: Option<&str>) {
        if let Some(table) = lock_or_recover(&self.names).as_mut() {
            table.finish_render(surface, output);
        }
    }

    /// Returns a name to the render queue when the translator was not ready.
    pub(crate) fn requeue_name_render(&self, surface: &str) {
        if let Some(table) = lock_or_recover(&self.names).as_mut() {
            table.requeue(surface);
        }
    }

    /// Adds names found by cloud detection in `seen`, the lines that were sent.
    pub(crate) fn add_detected_names(&self, names: &[(String, NameKind)], seen: &str) -> usize {
        let mut guard = lock_or_recover(&self.names);
        let Some(table) = guard.as_mut() else {
            return 0;
        };
        names
            .iter()
            .filter(|(surface, kind)| table.add_external(surface, *kind, seen))
            .count()
    }

    /// The script of the session's source language when it keeps a name table.
    pub(crate) fn names_source(&self) -> Option<SourceScript> {
        lock_or_recover(&self.names).as_ref().map(NameTable::source)
    }

    /// Clears replay evidence when the capture region changes. Names stay for
    /// the whole session.
    pub fn forget_recent_lines(&self) {
        lock_or_recover(&self.recent_translations).clear();
        *lock_or_recover(&self.last_line_at) = None;
    }

    fn backend_by_id(&self, id: BackendId) -> Option<&dyn TranslatorBackend> {
        self.backends
            .iter()
            .map(|b| b.as_ref())
            .find(|b| b.id() == id)
    }

    fn is_enabled(&self, id: BackendId) -> bool {
        match id {
            BackendId::LocalEngine => self.config.enable_local_engine,
            BackendId::Mock => self.config.allow_mock_fallback,
        }
    }

    fn ordered_backend_ids(&self) -> Vec<BackendId> {
        // Fallback order: local engine -> Mock (pass-through)
        vec![BackendId::LocalEngine, BackendId::Mock]
    }

    fn timeout_ms_for_backend(&self, id: BackendId) -> u64 {
        let timeout_ms = match id {
            BackendId::LocalEngine => self.config.local_engine.timeout_ms as u64,
            BackendId::Mock => self.backend_timeout_ms,
        };
        timeout_ms.clamp(1, 120_000)
    }

    /// Attempt translation with the local engine, degrading context tier on slow responses/timeouts.
    ///
    /// Returns `Some(outcome)` on success, `None` if all context tiers failed (caller should
    /// try next backend in fallback chain).
    #[allow(clippy::too_many_arguments)]
    async fn try_local_engine_with_context(
        &self,
        backend: &dyn TranslatorBackend,
        text: &str,
        source_language: &str,
        target_language: &str,
        full_context_prompt: Option<&str>,
        ready_state: ReadyState,
        total_timeout: Duration,
        attempt_policy: AttemptPolicy,
        warnings: &mut Vec<String>,
    ) -> Option<TranslationOutcome> {
        let started = Instant::now();
        let budget = AttemptBudget {
            started,
            total_timeout,
        };
        let history = names_enabled(&self.config).then(|| Arc::clone(&self.recent_translations));
        // Name hints add a few tokens, so a slow line is the engine, not the
        // hints: keep them on slow successes and drop them only on timeouts.
        let planner =
            TranslationPlanner::new(attempt_policy, Arc::clone(&self.diagnostics), history)
                .keep_context_when_slow();

        // The hint block is the same at both context tiers.
        let initial_tier = ContextTier::from_u8(self.context_tier.load(Ordering::SeqCst));
        let memory_only_prompt = full_context_prompt;

        let outcome = planner
            .run_tiered_sequence(
                backend,
                &TieredPlan {
                    text,
                    source_language,
                    target_language,
                    full_context_prompt,
                    memory_only_prompt,
                    initial_tier,
                    tier_store: &self.context_tier,
                },
                ready_state,
                &budget,
                warnings,
            )
            .await?;

        let TieredOutcome { translated, .. } = outcome;
        Some(TranslationOutcome {
            translated,
            backend_used: backend.id(),
            warnings: std::mem::take(warnings),
            display_state: TranslationDisplayState::Translated,
        })
    }
}

#[cfg(test)]
#[path = "manager_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "manager_tier_tests.rs"]
mod tier_tests;
