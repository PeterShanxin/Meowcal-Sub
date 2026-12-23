use super::*;
use tokio::time::{sleep, timeout_at};

pub async fn ensure_ready(
    runtime: &ManagedLocalRuntimeConfig,
    timeout: Duration,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<String, String> {
    ensure_ready_with_policy(
        runtime,
        Instant::now() + timeout,
        timeout,
        cpu_locked(),
        progress,
    )
    .await
}
pub(super) async fn default_ready(
    runtime: &ManagedLocalRuntimeConfig,
    deadline: Instant,
    timeout: Duration,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<String, String> {
    ensure_ready_with_policy(runtime, deadline, timeout, cpu_locked(), progress).await
}

// CPU loads on the measured Windows hosts often miss the one-second probe
// by a few milliseconds. Bound the faster checks to seconds 1–3.
fn health_poll_interval(backend: Backend, elapsed: Duration) -> Duration {
    if cfg!(all(
        windows,
        any(target_arch = "x86_64", target_arch = "aarch64")
    )) && backend == Backend::Cpu
        && (Duration::from_secs(1)..Duration::from_secs(3)).contains(&elapsed)
    {
        Duration::from_millis(125)
    } else {
        Duration::from_millis(500)
    }
}

/// How the engine ended before it was ready, or `None` while it runs.
fn owned_exit() -> Option<String> {
    let mut owned = OWNED_RUNTIME.get()?.lock().ok()?;
    match owned.as_mut().map(|active| active.child.try_wait()) {
        Some(Ok(Some(status))) => Some(format!("closed before it was ready ({status})")),
        Some(_) => None,
        None => Some("closed before it was ready".into()),
    }
}

/// GPU readiness failure retries on CPU within the remaining shared deadline.
async fn ensure_ready_with_policy(
    runtime: &ManagedLocalRuntimeConfig,
    deadline: Instant,
    timeout: Duration,
    force_cpu: bool,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<String, String> {
    let timeout_error = || {
        format!(
            "ENGINE_START_TIMEOUT: the translation engine was not ready within {} seconds",
            timeout.as_secs()
        )
    };
    if let Some(endpoint) = active_owned_endpoint(runtime) {
        let healthy = timeout_at(deadline, owned_runtime_is_healthy(runtime, &endpoint))
            .await
            .unwrap_or(false);
        if healthy && (!force_cpu || owned_backend() == Some(Backend::Cpu)) {
            return Ok(endpoint);
        }
    }
    if Instant::now() >= deadline {
        return Err(timeout_error());
    }
    let manifest = EngineManifest::shipped().map_err(|error| error.to_string())?;
    let runtime_spec = manifest
        .runtime_for_current_arch()
        .map_err(|error| error.to_string())?;
    let policy = effective_launch_policy(
        runtime_spec,
        !force_cpu && crate::engine_gpu_gate::gpu_allowed(runtime_spec),
        force_cpu,
    );
    if force_cpu && owned_backend() == Some(Backend::Gpu) {
        shutdown_owned();
    }
    let endpoint = start_with_policy(runtime, &manifest, &policy)?;
    let attempt_started = Instant::now();
    let attempt_deadline = readiness_deadline(deadline, attempt_started, policy.backend);
    let started = timeout_at(attempt_deadline, async {
        loop {
            let interval = health_poll_interval(policy.backend, attempt_started.elapsed());
            sleep(interval).await;
            // Waiting cannot help an engine that has already exited.
            if let Some(ended) = owned_exit() {
                return Err(ended);
            }
            if owned_runtime_is_healthy(runtime, &endpoint).await {
                return Ok(());
            }
        }
    })
    .await;
    if policy.backend != Backend::Gpu {
        return match started {
            Ok(Ok(())) => Ok(endpoint),
            Ok(Err(ended)) => Err(format!(
                "ENGINE_START_FAILED: the translation engine {ended}"
            )),
            Err(_) => Err(timeout_error()),
        };
    }
    // A GPU engine can pass health checks while generating corrupt output
    // (#105), so a GPU start counts only once it translates the sample.
    let failure = match started {
        Ok(Ok(())) => {
            let sample_started = Instant::now();
            let sample_deadline = gpu_sample_deadline(deadline, attempt_deadline, sample_started);
            match timeout_at(
                sample_deadline,
                crate::completion::sample(&endpoint, &manifest.model.id),
            )
            .await
            {
                Ok(Ok(())) => return Ok(endpoint),
                Ok(Err(error)) => format!("failed its sample translation ({error})"),
                Err(_) => format!(
                    "did not finish its sample translation within {} seconds",
                    sample_deadline
                        .saturating_duration_since(sample_started)
                        .as_secs()
                ),
            }
        }
        Ok(Err(ended)) => ended,
        Err(_) => format!(
            "did not become ready within {} seconds",
            attempt_deadline
                .saturating_duration_since(attempt_started)
                .as_secs()
        ),
    };
    let _ = writeln!(
        std::io::stderr().lock(),
        "HY-MT GPU engine {failure}; retrying on CPU ({} seconds remaining)",
        deadline.saturating_duration_since(Instant::now()).as_secs()
    );
    lock_cpu();
    progress(crate::inference_health::CPU_LOCK_EVENT.into());
    shutdown_owned();
    Box::pin(ensure_ready_with_policy(
        runtime, deadline, timeout, true, progress,
    ))
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn faster_cpu_detection_is_bounded_to_the_model_load_window() {
        // Zero-cost health requests give the maximum possible number of polls.
        for backend in [Backend::Cpu, Backend::Gpu, Backend::Npu] {
            let mut elapsed = Duration::ZERO;
            let mut probes = Vec::new();
            for _ in 0..32 {
                elapsed += health_poll_interval(backend, elapsed);
                probes.push(elapsed.as_millis());
            }
            assert_eq!(probes[..2], [500, 1000]);
            if cfg!(all(
                windows,
                any(target_arch = "x86_64", target_arch = "aarch64")
            )) && backend == Backend::Cpu
            {
                for loaded_ms in [1001, 1055, 1286, 2999] {
                    let next = probes.iter().find(|&&ms| ms >= loaded_ms).unwrap();
                    assert!(*next - loaded_ms <= 125);
                }
                assert_eq!(probes[2], 1125);
                assert!(probes.iter().filter(|&&ms| ms <= 3000).count() <= 18);
                assert!(probes.windows(2).all(|p| p[0] < 3000 || p[1] - p[0] == 500));
            } else {
                assert_eq!(elapsed, Duration::from_secs(16));
            }
        }
    }
}
