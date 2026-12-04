use super::*;
use std::io::Write;
use tokio::time::{sleep_until, timeout_at, Instant};

impl Session {
    pub(super) async fn complete(&mut self, params: &CompletionParams) -> Result<Value, Error> {
        let start = Instant::now();
        let budget = Duration::from_millis(params.timeout_ms);
        let prepare_at = start + budget / 2;
        let recovery = self.cpu_worker.as_ref().is_some_and(|w| w.use_for_next_cue);
        let result = timeout_at(start + budget, async {
            if let Some(worker) = self.cpu_worker.as_mut().filter(|w| w.use_for_next_cue) {
                completion::request(worker.ready_endpoint().await?, params).await
            } else {
                self.primary_completion(params, prepare_at).await
            }
        })
        .await;
        if let Some(worker) = &mut self.cpu_worker {
            worker.use_for_next_cue = result.is_err();
        }
        let mut response = match result {
            Err(_) => return Err(Error::new("TRANSPORT_ERROR", "Local completion timed out")),
            Ok(Err(error)) => {
                if recovery {
                    self.cpu_worker = None;
                } else if error.code == "NOT_READY" {
                    self.stop();
                }
                return Err(error);
            }
            Ok(Ok(response)) => response,
        };
        if !response.is_object() {
            return Err(Error::new("INVALID_RESPONSE", "Expected completion object"));
        }
        if !recovery && Instant::now() < prepare_at {
            self.cpu_worker = None;
        }
        let inference = self
            .cpu_worker
            .as_mut()
            .filter(|_| recovery)
            .map(|worker| &mut worker.inference)
            .unwrap_or(&mut self.inference);
        inference.record(&params.request, &mut response);
        Ok(response)
    }

    async fn primary_completion(
        &mut self,
        params: &CompletionParams,
        prepare_at: Instant,
    ) -> Result<Value, Error> {
        let endpoint = self
            .endpoint
            .as_deref()
            .ok_or_else(|| Error::new("NOT_READY", "Call ready before completion"))?;
        let runtime = self.paths.managed_config(&self.manifest);
        if !hy_mt_runtime::is_healthy(&runtime).await {
            return Err(Error::new(
                "NOT_READY",
                "Owned runtime is no longer healthy",
            ));
        }
        let request = completion::request(endpoint, params);
        tokio::pin!(request);
        if cfg!(target_arch = "aarch64")
            && !self.gpu
            && self.cpu_worker.is_none()
            && !self
                .manifest
                .launch
                .extra_args
                .iter()
                .any(|arg| crate::engine_launch::pins_threads(arg))
        {
            // Cold loading after expiry can consume the entire next cue. Prepare
            // a second slot only when the primary has spent half its budget.
            tokio::select! {
                biased;
                result = &mut request => return result,
                _ = sleep_until(prepare_at) => {
                    match hy_mt_runtime::RecoveryWorker::start(&runtime, &self.manifest) {
                        Ok(worker) => self.cpu_worker = Some(worker),
                        Err(error) => {
                            let _ = writeln!(std::io::stderr().lock(), "Could not prepare CPU timeout recovery: {error}");
                        }
                    }
                }
            }
        }
        request.await
    }
}
