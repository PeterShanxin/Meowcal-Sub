//! Only an explicit session stop enables idle release. Consumers hold the model
//! through queueing, execution and draining a response after caller cancellation.
use std::sync::{LazyLock, Mutex, Once};
use std::time::Duration;
use tokio::sync::watch;
use tokio::time::{sleep_until, Instant};

const WARM_INTERVAL: Duration = Duration::from_secs(300);
static WINDOW: LazyLock<IdleWindow> = LazyLock::new(IdleWindow::default);

#[derive(Default)]
struct State {
    stopped: bool,
    consumers: usize,
    deadline: Option<Instant>,
}

#[derive(Default)]
struct IdleWindow {
    state: watch::Sender<State>,
}

impl IdleWindow {
    fn set_stopped(&self, stopped: bool) {
        self.state.send_if_modified(|state| {
            // Repeated Stop must not extend the same quiet interval.
            if state.stopped == stopped {
                return false;
            }
            state.stopped = stopped;
            state.deadline =
                (stopped && state.consumers == 0).then(|| Instant::now() + WARM_INTERVAL);
            true
        });
    }

    fn using(&self) -> Activity<'_> {
        self.state.send_if_modified(|state| {
            state.consumers += 1;
            state.deadline.take().is_some()
        });
        Activity(self)
    }

    fn claim(&self, deadline: Instant) -> bool {
        self.state.send_if_modified(|state| {
            if state.deadline != Some(deadline) || Instant::now() < deadline {
                return false;
            }
            state.deadline = None;
            true
        })
    }
}

pub(crate) struct Activity<'a>(&'a IdleWindow);

impl Drop for Activity<'_> {
    fn drop(&mut self) {
        self.0.state.send_if_modified(|state| {
            state.consumers -= 1;
            if state.stopped && state.consumers == 0 {
                state.deadline = Some(Instant::now() + WARM_INTERVAL);
                return true;
            }
            false
        });
    }
}

pub(crate) fn activity() -> Activity<'static> {
    WINDOW.using()
}

pub(super) fn request_uses_model(method: &str, action: Option<&str>) -> bool {
    matches!(
        method,
        "complete" | "ready" | "install" | "checkRepair" | "recoverInference"
    ) || (method == "configureAutomatic" && matches!(action, Some("download" | "calibrate")))
}

pub(crate) fn capture_started() {
    WINDOW.set_stopped(false);
}

pub(crate) fn capture_stopped() {
    static START: Once = Once::new();
    START.call_once(|| {
        let mut changes = WINDOW.state.subscribe();
        tokio::spawn(async move {
            while let Some(deadline) = next_deadline(&mut changes).await {
                if let Err(error) = tokio::task::spawn_blocking(move || release(deadline)).await {
                    tracing::error!(%error, "Translation idle release failed");
                    break;
                }
            }
        });
    });
    WINDOW.set_stopped(true);
}

async fn next_deadline(changes: &mut watch::Receiver<State>) -> Option<Instant> {
    loop {
        let deadline = changes.borrow_and_update().deadline;
        if let Some(deadline) = deadline {
            tokio::select! {
                biased;
                changed = changes.changed() => changed.ok()?,
                () = sleep_until(deadline) => return Some(deadline),
            }
        } else {
            changes.changed().await.ok()?;
        }
    }
}

fn release(deadline: Instant) {
    // A status probe may own the transport at expiry. Recheck after obtaining
    // the slot so a new session or queued consumer can invalidate this release.
    let slot = super::TRANSLATION.get_or_init(|| Mutex::new(None));
    let mut process = crate::sync_utils::lock_or_recover(slot);
    if WINDOW.claim(deadline) && process.is_some() {
        super::invalidate_readiness();
        super::stop_process(&mut process, &super::TRANSLATION_KILL);
        tracing::info!("Released idle translation engine");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::time::{advance, timeout};

    #[tokio::test(start_paused = true)]
    async fn a_quiet_capture_and_a_restarted_capture_stay_warm() {
        let window = IdleWindow::default();
        let mut changes = window.state.subscribe();
        assert!(
            timeout(Duration::from_secs(301), next_deadline(&mut changes))
                .await
                .is_err()
        );
        window.set_stopped(true);
        let old = Instant::now() + Duration::from_secs(300);
        advance(Duration::from_secs(299)).await;
        assert!(!window.claim(old));
        window.set_stopped(false);
        assert!(
            timeout(Duration::from_secs(301), next_deadline(&mut changes))
                .await
                .is_err()
        );
        assert!(!window.claim(old));

        window.set_stopped(true);
        let stop = Instant::now();
        advance(Duration::from_secs(299)).await;
        window.set_stopped(true);
        let due = next_deadline(&mut changes).await.unwrap();
        assert_eq!(due.duration_since(stop), Duration::from_secs(300));
        assert!(window.claim(due));
        assert!(!window.claim(due));
    }

    #[tokio::test(start_paused = true)]
    async fn the_last_consumer_restarts_the_full_interval_even_after_a_timer_wakes() {
        let window = IdleWindow::default();
        let mut changes = window.state.subscribe();
        let draining = window.using();
        window.set_stopped(true);
        assert!(
            timeout(Duration::from_secs(301), next_deadline(&mut changes))
                .await
                .is_err()
        );
        drop(draining);
        let old = next_deadline(&mut changes).await.unwrap();
        // The idle worker can be waiting for a status probe to free the slot.
        let queued = window.using();
        let running = window.using();
        assert!(!window.claim(old));
        drop(queued);
        assert!(
            timeout(Duration::from_secs(301), next_deadline(&mut changes))
                .await
                .is_err()
        );
        drop(running);
        let last_use = Instant::now();
        let due = next_deadline(&mut changes).await.unwrap();
        assert_eq!(due.duration_since(last_use), Duration::from_secs(300));
        assert!(window.claim(due));

        let after_cold = window.using();
        drop(after_cold);
        assert!(window.claim(next_deadline(&mut changes).await.unwrap()));
    }

    #[test]
    fn status_and_profile_queries_do_not_extend_residency() {
        for method in ["status", "automaticProfile", "ocrRecognizeBgra"] {
            assert!(!request_uses_model(method, None), "{method}");
        }
        for method in ["complete", "ready", "install", "recoverInference"] {
            assert!(request_uses_model(method, None), "{method}");
        }
        for (action, consumes) in [
            ("claim", false),
            ("skip", false),
            ("download", true),
            ("calibrate", true),
        ] {
            assert_eq!(
                request_uses_model("configureAutomatic", Some(action)),
                consumes,
                "{action}"
            );
        }
    }
}
