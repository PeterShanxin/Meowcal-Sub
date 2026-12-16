// =============================================================================
// NAME_RENDER_LOOP.RS - the task that renders queued names
// =============================================================================
// Rendering shares the engine with live translation, so it only starts after a
// quiet window, gives way the moment a new line arrives, and has a time budget.
// =============================================================================

use super::{NameRenderer, Rendered, RENDER_QUIET_MS};
use crate::llm::TranslationManager;
use crate::session_lifecycle::sleep_until_stopped;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::watch;

/// Most names rendered in one quiet window.
pub(super) const RENDERS_PER_RUN: usize = 3;
/// Longest one rendering may take before the name is left out of hints.
pub(super) const RENDER_BUDGET: Duration = Duration::from_secs(8);

/// Releases a flag however the spawned task ends, panics included.
struct FlagGuard(Option<Arc<AtomicBool>>);

impl FlagGuard {
    /// Leaves the flag as it is, for when another task now owns it.
    fn disarm(&mut self) {
        self.0 = None;
    }
}

impl Drop for FlagGuard {
    fn drop(&mut self) {
        if let Some(flag) = &self.0 {
            flag.store(false, Ordering::SeqCst);
        }
    }
}

/// How one rendering ended.
enum Attempt {
    Done(Rendered),
    /// A new line arrived; the live translation goes first.
    Interrupted,
    TimedOut,
    Stopped,
}

/// Runs one rendering until it ends, a new line arrives, or the session stops.
async fn attempt(
    render: impl std::future::Future<Output = Rendered>,
    lines: &mut watch::Receiver<u64>,
    stop_rx: &mut watch::Receiver<bool>,
) -> Attempt {
    if *stop_rx.borrow() {
        return Attempt::Stopped;
    }
    tokio::select! {
        biased;
        _ = stop_rx.changed() => Attempt::Stopped,
        _ = lines.changed() => Attempt::Interrupted,
        result = tokio::time::timeout(RENDER_BUDGET, render) => match result {
            Ok(rendered) => Attempt::Done(rendered),
            Err(_) => Attempt::TimedOut,
        },
    }
}

/// Waits until no new line has arrived for a quiet window; false on stop.
async fn quiet_window(
    lines: &mut watch::Receiver<u64>,
    stop_rx: &mut watch::Receiver<bool>,
) -> bool {
    loop {
        lines.borrow_and_update();
        sleep_until_stopped(Duration::from_millis(RENDER_QUIET_MS), stop_rx).await;
        if *stop_rx.borrow() {
            return false;
        }
        if !lines.has_changed().unwrap_or(false) {
            return true;
        }
    }
}

/// Renders queued names; shared by new lines and cloud results.
#[derive(Clone)]
pub(super) struct RenderLoop {
    pub(super) manager: Arc<TranslationManager>,
    pub(super) renderer: Arc<dyn NameRenderer>,
    pub(super) lines: Arc<watch::Sender<u64>>,
    pub(super) running: Arc<AtomicBool>,
    pub(super) source: String,
    pub(super) target: String,
}

impl RenderLoop {
    pub(super) fn schedule(&self, mut stop_rx: watch::Receiver<bool>) {
        if self.running.swap(true, Ordering::SeqCst) {
            return;
        }
        let this = self.clone();
        let mut guard = FlagGuard(Some(Arc::clone(&self.running)));
        let mut lines = self.lines.subscribe();
        tokio::spawn(async move {
            'run: loop {
                if !quiet_window(&mut lines, &mut stop_rx).await {
                    return;
                }
                for _ in 0..RENDERS_PER_RUN {
                    let Some(job) = this.manager.next_name_render() else {
                        // A name queued after the check above would otherwise
                        // wait for the next line, so look once more.
                        this.running.store(false, Ordering::SeqCst);
                        let Some(late) = this.manager.next_name_render() else {
                            guard.disarm();
                            return;
                        };
                        this.manager.requeue_name_render(&late.surface);
                        if this.running.swap(true, Ordering::SeqCst) {
                            guard.disarm();
                            return;
                        }
                        continue 'run;
                    };
                    let render = this.renderer.render(&job.text, &this.source, &this.target);
                    match attempt(render, &mut lines, &mut stop_rx).await {
                        Attempt::Done(Rendered::Text(out)) => {
                            this.manager.finish_name_render(&job.surface, Some(&out));
                        }
                        Attempt::Done(Rendered::Failed) | Attempt::TimedOut => {
                            this.manager.finish_name_render(&job.surface, None);
                        }
                        Attempt::Interrupted => {
                            this.manager.requeue_name_render(&job.surface);
                            continue 'run;
                        }
                        Attempt::Done(Rendered::NotReady) | Attempt::Stopped => {
                            this.manager.requeue_name_render(&job.surface);
                            return;
                        }
                    }
                    if lines.has_changed().unwrap_or(true) {
                        continue 'run;
                    }
                }
            }
        });
    }
}
