use super::*;
use std::sync::{Arc, Mutex};

/// The primary can still be inside a CPU graph after its HTTP caller leaves.
/// b10155 fixes its thread pool at launch, so isolate the next cue in its own slot.
pub(crate) struct RecoveryWorker {
    child: Child,
    endpoint: String,
    pub(crate) use_for_next_cue: bool,
    pub(crate) inference: crate::inference_health::InferenceHealth,
    #[cfg(test)]
    cooperative_exit: Option<std::sync::mpsc::Sender<std::io::Result<std::process::ExitStatus>>>,
}

impl RecoveryWorker {
    pub(crate) fn start(
        runtime: &ManagedLocalRuntimeConfig,
        manifest: &EngineManifest,
    ) -> Result<Self, String> {
        let port = select_loopback_port(0)?;
        let policy = effective_launch_policy(
            manifest
                .runtime_for_current_arch()
                .map_err(|e| e.to_string())?,
            false,
            true,
        );
        let args = launch_arguments(
            runtime,
            manifest,
            &policy,
            &port.to_string(),
            Schedule::CpuRecovery,
        );
        let child = spawn_owned(&crate::packaged_runtime::executable_for(runtime), args)?;
        info!(
            pid = child.id(),
            "Started single-thread CPU timeout recovery"
        );
        Ok(Self {
            child,
            use_for_next_cue: false,
            inference: Default::default(),
            endpoint: format!("http://127.0.0.1:{port}"),
            #[cfg(test)]
            cooperative_exit: None,
        })
    }

    #[cfg(test)]
    pub(crate) fn with_cooperative_exit(
        child: Child,
        endpoint: String,
        reaped: std::sync::mpsc::Sender<std::io::Result<std::process::ExitStatus>>,
    ) -> Self {
        Self {
            child,
            endpoint,
            use_for_next_cue: true,
            inference: Default::default(),
            cooperative_exit: Some(reaped),
        }
    }

    pub(crate) async fn ready_endpoint(&mut self) -> Result<&str, String> {
        loop {
            let healthy = tokio::time::timeout(
                Duration::from_millis(100),
                is_endpoint_healthy(&self.endpoint),
            )
            .await
            .unwrap_or(false);
            if self
                .child
                .try_wait()
                .map_err(|error| error.to_string())?
                .is_some()
            {
                return Err("CPU recovery worker exited during startup".into());
            }
            if healthy {
                return Ok(&self.endpoint);
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
    }
}

impl Drop for RecoveryWorker {
    fn drop(&mut self) {
        #[cfg(test)]
        if let Some(reaped) = self.cooperative_exit.take() {
            let _ = reaped.send(self.child.wait());
            return;
        }
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Clone)]
pub(crate) struct RecoveryWorkerReap(Arc<Mutex<Option<RecoveryWorker>>>);

impl RecoveryWorkerReap {
    pub(crate) fn start(worker: RecoveryWorker) -> Self {
        let reap = Self(Arc::new(Mutex::new(Some(worker))));
        let background = reap.clone();
        tokio::task::spawn_blocking(move || background.finish());
        reap
    }

    pub(crate) fn is_finished(&self) -> bool {
        self.0.try_lock().is_ok_and(|worker| worker.is_none())
    }

    pub(crate) fn finish(&self) {
        // Hold the slot until the child exits. Shutdown can also take ownership
        // here if the blocking task is still queued.
        if let Ok(mut worker) = self.0.lock() {
            drop(worker.take());
        }
    }
}
