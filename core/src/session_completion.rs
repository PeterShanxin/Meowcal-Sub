use super::*;
use std::io::Write;
use tokio::time::{error::Elapsed, sleep_until, timeout_at, Instant};

type CompletionResult = Result<Result<Value, Error>, Elapsed>;

#[derive(Debug, PartialEq, Eq)]
enum WorkerDisposition {
    Discard,
    RecoverNextCue,
    Standby,
}

fn worker_disposition(recovery: bool, result: &CompletionResult) -> WorkerDisposition {
    match (recovery, result) {
        // A recovery attempt gets one cue. If it failed, the following cue
        // must not queue behind the same single-thread worker.
        (true, Err(_) | Ok(Err(_))) => WorkerDisposition::Discard,
        (false, Err(_)) => WorkerDisposition::RecoverNextCue,
        (_, Ok(_)) => WorkerDisposition::Standby,
    }
}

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
        if self.backend == Some(Backend::Npu) && !matches!(result, Ok(Ok(_))) {
            if result.is_err() && !self.npu_timed_out {
                // A single expired subtitle deadline can occur on a healthy device.
                self.npu_timed_out = true;
                return Err(Error::new("TRANSPORT_ERROR", "Local completion timed out"));
            }
            // The outer consumer may replace Core after a transport error. Persist
            // the failing pin before returning so the next ready starts the fallback.
            self.reject_npu();
            self.stop();
            return Err(Error::new(
                "NOT_READY",
                "Snapdragon runtime stopped; prepare the fallback engine",
            ));
        }
        self.npu_timed_out = false;
        match worker_disposition(recovery, &result) {
            WorkerDisposition::Discard => self.retire_cpu_worker(),
            disposition => {
                if let Some(worker) = &mut self.cpu_worker {
                    worker.use_for_next_cue = disposition == WorkerDisposition::RecoverNextCue;
                }
            }
        }
        let mut response = match result {
            Err(_) => return Err(Error::new("TRANSPORT_ERROR", "Local completion timed out")),
            Ok(Err(error)) => {
                if !recovery && error.code == "NOT_READY" {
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
            self.retire_cpu_worker();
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

    fn retire_cpu_worker(&mut self) {
        if let Some(worker) = self.cpu_worker.take() {
            self.cpu_worker_reap = Some(hy_mt_runtime::RecoveryWorkerReap::start(worker));
        }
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
            && self.backend == Some(Backend::Cpu)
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
                    if self.cpu_worker_reap.as_ref().is_some_and(|reap| !reap.is_finished()) {
                        return request.await;
                    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slow_exit_child() {
        if std::env::var_os("MEOWCAL_TEST_RECOVERY_CHILD").is_some() {
            // The parent controls when the owned child can exit.
            std::io::copy(&mut std::io::stdin().lock(), &mut std::io::sink()).unwrap();
        }
    }

    #[tokio::test(start_paused = true)]
    async fn completion_returns_before_the_recovery_child_is_reaped() {
        use std::process::{Command, Stdio};
        use std::sync::mpsc;

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let mut service = Service::default();
        service
            .hello(
                serde_json::from_value(json!({
                    "client": "sub1", "profile": "development", "expectedVersion": CORE_VERSION,
                    "storageRoot": std::env::temp_dir()
                }))
                .unwrap(),
            )
            .unwrap();
        let session = service.session.as_mut().unwrap();
        let mut child = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "service::session_completion::tests::slow_exit_child",
            ])
            .env("MEOWCAL_TEST_RECOVERY_CHILD", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let (reaped, exit_status) = mpsc::channel();
        session.cpu_worker = Some(hy_mt_runtime::RecoveryWorker::with_cooperative_exit(
            child,
            format!("http://{}", listener.local_addr().unwrap()),
            reaped,
        ));
        let (returned, response) = mpsc::channel();
        let release_child = std::thread::spawn(move || {
            let returned = response.recv_timeout(Duration::from_secs(2)).is_ok();
            drop(stdin);
            returned
        });

        let result = session
            .complete(&CompletionParams {
                request: json!({}),
                timeout_ms: 1,
            })
            .await;
        let reaping = session
            .cpu_worker_reap
            .as_ref()
            .is_some_and(|reap| !reap.is_finished());
        let _ = returned.send(());
        let returned_before_exit = release_child.join().unwrap();
        assert!(exit_status
            .recv_timeout(Duration::from_secs(5))
            .unwrap()
            .unwrap()
            .success());
        assert_eq!(result.unwrap_err().code, "TRANSPORT_ERROR");
        assert!(
            returned_before_exit,
            "completion waited for the recovery child"
        );
        assert!(session.cpu_worker.is_none());
        assert!(
            reaping,
            "the recovery slot stays occupied until reap finishes"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn consecutive_timeouts_discard_recovery_worker() {
        let time_out = || async {
            timeout_at(
                Instant::now() + Duration::from_millis(1),
                std::future::pending::<Result<Value, Error>>(),
            )
            .await
        };

        let primary_timeout = time_out().await;
        let primary_disposition = worker_disposition(false, &primary_timeout);
        assert_eq!(primary_disposition, WorkerDisposition::RecoverNextCue);

        let recovery_timeout = time_out().await;
        let next = worker_disposition(
            primary_disposition == WorkerDisposition::RecoverNextCue,
            &recovery_timeout,
        );
        assert_eq!(next, WorkerDisposition::Discard);
    }

    #[test]
    fn completed_recovery_returns_to_primary_or_drops_failed_worker() {
        let success = Ok(Ok(serde_json::json!({})));
        let failure = Ok(Err(Error::new("NOT_READY", "Recovery worker stopped")));
        assert_eq!(
            worker_disposition(true, &success),
            WorkerDisposition::Standby
        );
        assert_eq!(
            worker_disposition(true, &failure),
            WorkerDisposition::Discard
        );
        assert_eq!(
            worker_disposition(false, &failure),
            WorkerDisposition::Standby
        );
    }
}
