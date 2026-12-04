use super::*;

/// The primary can still be inside a CPU graph after its HTTP caller leaves.
/// b10155 fixes its thread pool at launch, so isolate the next cue in its own slot.
pub(crate) struct RecoveryWorker {
    child: Child,
    endpoint: String,
    pub(crate) use_for_next_cue: bool,
    pub(crate) inference: crate::inference_health::InferenceHealth,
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
        let child = spawn_owned(std::path::Path::new(&runtime.executable_path), args)?;
        info!(
            pid = child.id(),
            "Started single-thread CPU timeout recovery"
        );
        Ok(Self {
            child,
            use_for_next_cue: false,
            inference: Default::default(),
            endpoint: format!("http://127.0.0.1:{port}"),
        })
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
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
