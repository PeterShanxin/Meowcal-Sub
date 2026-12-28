use crate::overlay::preparation::{cancelled, Preparation, StartError};
use crate::startup_gate::StartupGate;
use crate::sync_utils::lock_or_recover;
use std::future::Future;
use std::sync::Mutex;
use std::time::Duration;
use tokio::sync::{oneshot, watch, MutexGuard};
use tokio::task::{AbortHandle, JoinHandle};

#[derive(Clone)]
struct CaptureTask {
    abort: AbortHandle,
    done: watch::Receiver<bool>,
}

/// Serializes session transitions and engine maintenance.
pub struct SessionLifecycle {
    pub control: tokio::sync::Mutex<Preparation>,
    pub(crate) update: crate::update_handoff::UpdateGate,
    maintenance: tokio::sync::Mutex<()>,
    task: Mutex<Option<CaptureTask>>,
    stops: watch::Sender<u64>,
    opening: Mutex<Option<(String, oneshot::Sender<()>)>>,
}

impl Default for SessionLifecycle {
    fn default() -> Self {
        Self {
            control: Default::default(),
            update: Default::default(),
            maintenance: Default::default(),
            task: Default::default(),
            stops: watch::channel(0).0,
            opening: Mutex::default(),
        }
    }
}

impl SessionLifecycle {
    // Lock order: maintenance, session control, then the update attempt.
    // With control held, preparation may probe maintenance but must never wait for it.
    pub(crate) fn reserve_update(&self, id: Option<&str>) -> Result<MutexGuard<'_, ()>, String> {
        let reservation = self
            .maintenance
            .try_lock()
            .map_err(|_| "CORE_INSTALL_BUSY")?;
        if let Some(id) = id {
            self.update.begin(id)?;
        } else {
            self.update.allow_start()?;
        }
        Ok(reservation)
    }

    pub(crate) fn try_lock_for_maintenance(
        &self,
        running: impl FnOnce() -> bool,
    ) -> Result<MutexGuard<'_, ()>, &'static str> {
        let reservation = self
            .maintenance
            .try_lock()
            .map_err(|_| "TRANSLATION_ACTIVE")?;
        let guard = self.control.try_lock().map_err(|_| "TRANSLATION_ACTIVE")?;
        self.update
            .allow_start()
            .map_err(|_| "UPDATE_IN_PROGRESS")?;
        if !matches!(*guard, Preparation::Idle | Preparation::Failed { .. }) || running() {
            return Err("TRANSLATION_ACTIVE");
        }
        Ok(reservation)
    }

    pub(crate) async fn reserve_recovery(
        &self,
        running: impl FnOnce() -> bool,
    ) -> Result<MutexGuard<'_, ()>, &'static str> {
        let reservation = self.maintenance.lock().await;
        let guard = self.control.lock().await;
        self.update
            .allow_start()
            .map_err(|_| "UPDATE_IN_PROGRESS")?;
        if !matches!(*guard, Preparation::Idle | Preparation::Failed { .. }) || running() {
            return Err("TRANSLATION_ACTIVE");
        }
        Ok(reservation)
    }

    // Called with control held, immediately before reserving a prepared start.
    pub(crate) fn maintaining(&self) -> bool {
        self.maintenance.try_lock().is_err()
    }

    pub async fn lock_for_start(
        &self,
        request_id: Option<&str>,
        gate: &StartupGate,
    ) -> Result<MutexGuard<'_, Preparation>, StartError> {
        if request_id.is_none() {
            gate.wait_until_ready().await?;
        }
        let _reservation = self.maintenance.lock().await;
        let pending = self.control.lock().await;
        // Home can send Start while a cancelled overlay is still closing.
        if let Some(id) = request_id {
            pending.selected(id)?;
        }
        Ok(pending)
    }

    /// Resolves when a Stop is requested after this call. A Start takes it
    /// before it queues for the transition, so a Stop never waits for the
    /// reader that Start is still opening.
    pub fn stop_requests(&self) -> watch::Receiver<u64> {
        self.stops.subscribe()
    }

    /// Start holds control while opening the reader and graphics device.
    /// Cancel can interrupt only the request that owns this wait.
    pub(crate) async fn wait_for_start<F: Future>(
        &self,
        id: Option<&str>,
        mut stop: watch::Receiver<u64>,
        open: F,
    ) -> Result<F::Output, StartError> {
        let (signal, cancel) = oneshot::channel();
        *lock_or_recover(&self.opening) = id.map(|id| (id.to_owned(), signal));
        let _clear = scopeguard::guard((), |_| *lock_or_recover(&self.opening) = None);
        tokio::select! {
            biased;
            _ = stop.changed() => Err(cancelled()),
            _ = cancel, if id.is_some() => Err(cancelled()),
            result = open => Ok(result),
        }
    }

    pub(crate) async fn lock_for_cancel(&self, id: &str) -> MutexGuard<'_, Preparation> {
        let opening = lock_or_recover(&self.opening).take_if(|(current, _)| current == id);
        if let Some((_, signal)) = opening {
            let _ = signal.send(());
        }
        self.control.lock().await
    }

    pub async fn lock_for_stop(&self) -> MutexGuard<'_, Preparation> {
        self.stops.send_modify(|requests| *requests += 1);
        let mut pending = self.control.lock().await;
        pending.clear();
        pending
    }

    pub fn monitor(&self, task: JoinHandle<()>) {
        let (finished, done) = watch::channel(false);
        *lock_or_recover(&self.task) = Some(CaptureTask {
            abort: task.abort_handle(),
            done,
        });
        tokio::spawn(async move {
            if let Err(error) = task.await {
                if error.is_panic() {
                    tracing::error!(%error, "Translation loop panicked; capture cleanup completed");
                } else {
                    tracing::info!("Translation loop was cancelled");
                }
            }
            finished.send_replace(true);
        });
    }

    pub async fn wait_stopped(&self) -> Result<(), String> {
        // Keep ownership in the slot even if the Stop command itself is dropped.
        let task = lock_or_recover(&self.task).clone();
        if let Some(mut task) = task {
            let completed = match tokio::time::timeout(Duration::from_secs(1), async {
                task.done.wait_for(|done| *done).await.map(|_| ())
            })
            .await
            {
                Ok(result) => result,
                Err(_) => {
                    task.abort.abort();
                    tokio::time::timeout(Duration::from_secs(1), task.done.wait_for(|done| *done))
                        .await
                        .map_err(|_| "Capture is still stopping. Please retry Stop.".to_string())?
                        .map(|_| ())
                }
            };
            completed.map_err(|_| "Capture task monitor disconnected.".to_string())?;
            *lock_or_recover(&self.task) = None;
        }
        Ok(())
    }
}

/// Dropping a pending OCR future cancels its Core transport without touching inference.
pub(crate) async fn until_stopped<F: Future>(
    work: F,
    stop: &mut watch::Receiver<bool>,
) -> Option<F::Output> {
    if *stop.borrow() {
        return None;
    }
    tokio::select! {
        biased;
        _ = stop.changed() => None,
        result = work => Some(result),
    }
}

pub(crate) async fn sleep_until_stopped(duration: Duration, stop: &mut watch::Receiver<bool>) {
    until_stopped(tokio::time::sleep(duration), stop).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    };

    #[tokio::test]
    async fn maintenance_leaves_home_reads_and_language_edits_available() {
        let state = crate::app_state::AppState::default();
        let _guard = state
            .session_lifecycle
            .try_lock_for_maintenance(|| false)
            .unwrap();
        assert!(
            tokio::time::timeout(Duration::from_millis(100), state.settled_running())
                .await
                .is_ok()
        );
        assert!(state.session_lifecycle.control.try_lock().is_ok());
        assert!(state
            .session_lifecycle
            .try_lock_for_maintenance(|| false)
            .is_err());
    }

    #[tokio::test]
    async fn start_waits_for_maintenance_to_release_the_transition() {
        let lifecycle = SessionLifecycle::default();
        let gate = StartupGate::default();
        gate.mark_ready();
        let maintenance = lifecycle.try_lock_for_maintenance(|| false).unwrap();
        let start = lifecycle.lock_for_start(None, &gate);
        tokio::pin!(start);
        tokio::select! {
            biased;
            _ = &mut start => panic!("Start entered during maintenance"),
            () = std::future::ready(()) => (),
        }
        drop(maintenance);
        let _start = start.await.unwrap();
        assert_eq!(
            lifecycle.try_lock_for_maintenance(|| false).err(),
            Some("TRANSLATION_ACTIVE")
        );
    }

    #[tokio::test]
    async fn stop_signals_a_start_that_holds_the_transition_for_its_reader() {
        let lifecycle = SessionLifecycle::default();
        let mut stops = lifecycle.stop_requests();
        let start = lifecycle.control.lock().await;
        assert!(!stops.has_changed().unwrap());
        let stop = lifecycle.lock_for_stop();
        tokio::pin!(stop);
        tokio::select! {
            biased;
            _ = &mut stop => panic!("Stop entered while Start held the transition"),
            () = std::future::ready(()) => (),
        }
        stops.changed().await.unwrap();
        drop(start);
        drop(stop.await);
        assert!(!lifecycle.stop_requests().has_changed().unwrap());
    }

    #[tokio::test]
    async fn maintenance_rejects_start_preparation_and_active_capture() {
        let lifecycle = SessionLifecycle::default();
        assert_eq!(
            lifecycle.try_lock_for_maintenance(|| true).err(),
            Some("TRANSLATION_ACTIVE")
        );
        *lifecycle.control.lock().await = Preparation::Opening("start".into());
        assert_eq!(
            lifecycle.try_lock_for_maintenance(|| false).err(),
            Some("TRANSLATION_ACTIVE")
        );
        *lifecycle.control.lock().await = Preparation::Failed {
            id: "start".into(),
            message: "Engine setup failed".into(),
        };
        assert!(lifecycle.try_lock_for_maintenance(|| false).is_ok());
    }

    #[tokio::test]
    async fn stop_waits_for_delayed_ocr_to_drop_and_old_cleanup_to_finish() {
        let lifecycle = SessionLifecycle::default();
        let cleaned = Arc::new(AtomicBool::new(false));
        let released = cleaned.clone();
        let (stop, mut receiver) = watch::channel(false);
        let (entered, waiting) = tokio::sync::oneshot::channel();
        lifecycle.monitor(tokio::spawn(async move {
            let _cleanup = scopeguard::guard((), |_| released.store(true, Ordering::SeqCst));
            let _ = entered.send(());
            let result = until_stopped(std::future::pending::<()>(), &mut receiver).await;
            assert!(result.is_none());
            tokio::task::yield_now().await;
        }));
        waiting.await.unwrap();
        stop.send(true).unwrap();
        lifecycle.wait_stopped().await.unwrap();
        assert!(cleaned.load(Ordering::SeqCst));
        assert!(lock_or_recover(&lifecycle.task).is_none());
    }

    #[tokio::test(start_paused = true)]
    async fn bounded_teardown_aborts_a_task_that_does_not_observe_stop() {
        let lifecycle = SessionLifecycle::default();
        let cleaned = Arc::new(AtomicBool::new(false));
        let released = cleaned.clone();
        lifecycle.monitor(tokio::spawn(async move {
            let _cleanup = scopeguard::guard((), |_| released.store(true, Ordering::SeqCst));
            std::future::pending::<()>().await;
        }));
        tokio::task::yield_now().await;
        lifecycle.wait_stopped().await.unwrap();
        assert!(cleaned.load(Ordering::SeqCst));
        lifecycle.wait_stopped().await.unwrap();
    }

    #[tokio::test]
    async fn a_completed_or_already_stopped_ocr_cannot_publish_late_results() {
        let (stop, mut receiver) = watch::channel(false);
        assert_eq!(until_stopped(async { 7 }, &mut receiver).await, Some(7));
        stop.send(true).unwrap();
        assert_eq!(until_stopped(async { 8 }, &mut receiver).await, None);
    }

    #[tokio::test(start_paused = true)]
    async fn stop_interrupts_the_capture_interval() {
        let (stop, mut receiver) = watch::channel(false);
        let started = tokio::time::Instant::now();
        let waiting = tokio::spawn(async move {
            sleep_until_stopped(Duration::from_millis(250), &mut receiver).await;
        });
        tokio::task::yield_now().await;
        tokio::time::advance(Duration::from_millis(30)).await;
        stop.send(true).unwrap();
        waiting.await.unwrap();
        assert_eq!(started.elapsed(), Duration::from_millis(30));
    }
}
