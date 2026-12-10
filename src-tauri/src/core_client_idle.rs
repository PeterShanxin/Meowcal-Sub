//! Session stop and standalone maintenance enable idle release. Consumers hold
//! the model through queueing, execution and draining after caller cancellation.
use std::sync::{LazyLock, Mutex, Once};
use std::time::Duration;
use tokio::sync::watch;
use tokio::time::{sleep_until, Instant};

const WARM_INTERVAL: Duration = Duration::from_secs(300);
static WINDOW: LazyLock<IdleWindow> = LazyLock::new(IdleWindow::default);

#[derive(Default)]
struct State {
    release_enabled: bool,
    consumers: usize,
    deadline: Option<Instant>,
}

#[derive(Default)]
struct IdleWindow {
    state: watch::Sender<State>,
}

impl IdleWindow {
    fn set_release_enabled(&self, enabled: bool) {
        self.state.send_if_modified(|state| {
            // Repeated Stop must not extend the same quiet interval.
            if state.release_enabled == enabled {
                return false;
            }
            state.release_enabled = enabled;
            state.deadline =
                (enabled && state.consumers == 0).then(|| Instant::now() + WARM_INTERVAL);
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
            if state.release_enabled && state.consumers == 0 {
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

#[derive(Debug, PartialEq, Eq)]
pub(super) enum ModelUse {
    Consumer,
    Maintenance,
}

pub(super) fn request_model_use(method: &str, action: Option<&str>) -> Option<ModelUse> {
    match (method, action) {
        ("checkRepair", _) | ("configureAutomatic", Some("download" | "calibrate")) => {
            Some(ModelUse::Maintenance)
        }
        ("complete" | "ready" | "install" | "recoverInference", _) => Some(ModelUse::Consumer),
        _ => None,
    }
}

pub(crate) fn capture_started() {
    WINDOW.set_release_enabled(false);
}

pub(crate) fn capture_stopped() {
    arm_release();
}

pub(super) fn arm_release() {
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
    WINDOW.set_release_enabled(true);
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

    #[cfg(windows)]
    #[tokio::test(start_paused = true)]
    #[ignore = "requires reviewed Core and an empty private MEOWCAL_CORE_TEST_STORAGE; run alone"]
    async fn first_calibration_request_releases_only_translation() {
        use super::super::{
            automatic_profile, ocr_languages_blocking, owned_pid, register_headless,
        };
        let storage = std::env::var_os("MEOWCAL_CORE_TEST_STORAGE").expect("test storage");
        register_headless(Some(storage.into()), Vec::new()).expect("register Core");
        let _shutdown = scopeguard::guard((), |_| super::super::shutdown_owned());
        ocr_languages_blocking().expect("independent OCR process");
        let ocr_pid = || {
            super::super::OCR
                .get()
                .and_then(|slot| slot.lock().ok()?.as_ref().map(super::super::Transport::pid))
        };
        let ocr = ocr_pid().expect("OCR PID");
        automatic_profile(Some("calibrate"), std::sync::Arc::new(|_| {}))
            .await
            .expect("calibration request completed");
        let finished = Instant::now();
        let translation = owned_pid().expect("translation PID");
        assert_ne!(translation, ocr);
        assert_eq!(
            WINDOW.state.borrow().deadline,
            Some(finished + WARM_INTERVAL),
            "first calibration must arm idle release"
        );
        advance(WARM_INTERVAL).await;
        timeout(Duration::from_secs(5), async {
            while owned_pid().is_some() {
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
        })
        .await
        .expect("idle translation process exits");
        assert_eq!(ocr_pid(), Some(ocr));
    }

    #[tokio::test(start_paused = true)]
    async fn a_quiet_capture_and_a_restarted_capture_stay_warm() {
        let window = IdleWindow::default();
        let mut changes = window.state.subscribe();
        assert!(
            timeout(Duration::from_secs(301), next_deadline(&mut changes))
                .await
                .is_err()
        );
        window.set_release_enabled(true);
        let old = Instant::now() + Duration::from_secs(300);
        advance(Duration::from_secs(299)).await;
        assert!(!window.claim(old));
        window.set_release_enabled(false);
        assert!(
            timeout(Duration::from_secs(301), next_deadline(&mut changes))
                .await
                .is_err()
        );
        assert!(!window.claim(old));

        window.set_release_enabled(true);
        let stop = Instant::now();
        advance(Duration::from_secs(299)).await;
        window.set_release_enabled(true);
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
        window.set_release_enabled(true);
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
            assert_eq!(request_model_use(method, None), None, "{method}");
        }
        for method in ["complete", "ready", "install", "recoverInference"] {
            assert_eq!(request_model_use(method, None), Some(ModelUse::Consumer));
        }
        assert_eq!(
            request_model_use("checkRepair", None),
            Some(ModelUse::Maintenance)
        );
        for action in ["claim", "skip"] {
            assert_eq!(request_model_use("configureAutomatic", Some(action)), None);
        }
        for action in ["download", "calibrate"] {
            assert_eq!(
                request_model_use("configureAutomatic", Some(action)),
                Some(ModelUse::Maintenance)
            );
        }
    }

    #[tokio::test(start_paused = true)]
    async fn confirming_an_area_and_prewarming_before_start_does_not_arm_release() {
        let window = IdleWindow::default();
        let mut changes = window.state.subscribe();
        let selecting = window.using();
        drop(selecting);
        let prewarm = window.using();
        drop(prewarm);
        assert!(timeout(
            WARM_INTERVAL + Duration::from_secs(1),
            next_deadline(&mut changes)
        )
        .await
        .is_err());
    }

    #[tokio::test(start_paused = true)]
    async fn first_repair_arms_after_all_work_finishes_and_start_clears_the_deadline() {
        let window = IdleWindow::default();
        let repair = window.using();
        let translation = window.using();
        drop(translation);
        window.set_release_enabled(true);
        assert_eq!(window.state.borrow().deadline, None);
        advance(Duration::from_secs(15)).await;
        drop(repair);
        let due = Instant::now() + WARM_INTERVAL;
        assert_eq!(window.state.borrow().deadline, Some(due));
        advance(WARM_INTERVAL - Duration::from_secs(1)).await;
        assert!(!window.claim(due));
        window.set_release_enabled(false);
        advance(Duration::from_secs(1)).await;
        assert!(!window.claim(due));
        assert_eq!(window.state.borrow().deadline, None);
    }
}
