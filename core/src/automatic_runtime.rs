use super::*;
use crate::automatic::{self, ResultSet, Trial};
use tokio::time::{sleep, timeout_at};

fn gpu_candidate(manifest: &EngineManifest) -> bool {
    use crate::engine_manifest::VULKAN_X64_B10155_RUNTIME_ID;
    let Ok(spec) = manifest.runtime_for_current_arch() else {
        return false;
    };
    if spec.id == VULKAN_X64_B10155_RUNTIME_ID {
        !crate::engine_gpu_gate::adapters().is_empty()
    } else {
        crate::engine_gpu_gate::gpu_allowed(spec)
    }
}

pub(super) fn automatic_launch_policy(
    spec: &crate::engine_manifest::RuntimeSpec,
    lane: Backend,
) -> LaunchPolicy {
    if lane == Backend::Npu {
        return LaunchPolicy {
            backend: Backend::Npu,
            offload_layers: 99,
            launch_args: [
                "--device",
                "HTP0",
                "--fit",
                "off",
                "--offline",
                "--cors-origins",
                "localhost",
            ]
            .map(str::to_owned)
            .to_vec(),
        };
    }
    let mut policy = effective_launch_policy(spec, lane != Backend::Cpu, lane == Backend::Cpu);
    if lane == Backend::Gpu && spec.id == crate::engine_manifest::VULKAN_X64_B10155_RUNTIME_ID {
        // A driver-less Vulkan build can silently run on the CPU unless a device is named.
        policy
            .launch_args
            .extend(["--device".into(), "Vulkan0".into()]);
    }
    policy
}

async fn launch(
    paths: &HyMtInstallPaths,
    runtime: &ManagedLocalRuntimeConfig,
    manifest: &EngineManifest,
    lane: Backend,
) -> Result<String, String> {
    let spec = manifest
        .runtime_for_current_arch()
        .map_err(|e| e.to_string())?;
    let policy = automatic_launch_policy(spec, lane);
    let executable = match lane {
        Backend::Npu => {
            let exe = crate::snapdragon::executable(paths)
                .await
                .ok_or("NPU unavailable")?;
            Some(exe)
        }
        Backend::Gpu => {
            if !crate::engine_gpu_gate::accelerator_headroom() || !gpu_candidate(manifest) {
                return Err("GPU unavailable".into());
            }
            None
        }
        Backend::Cpu => None,
    };
    let endpoint = start_owned_backend(runtime, manifest, &policy, executable.as_deref())?;
    while !owned_runtime_is_healthy(runtime, &endpoint).await {
        if active_owned_endpoint(runtime).is_none() {
            return Err("Translation worker exited".into());
        }
        sleep(Duration::from_millis(100)).await;
    }
    Ok(endpoint)
}

async fn trial(
    paths: &HyMtInstallPaths,
    runtime: &ManagedLocalRuntimeConfig,
    manifest: &EngineManifest,
    lane: Backend,
) -> Result<(String, Trial), String> {
    let launched = Instant::now();
    let endpoint = launch(paths, runtime, manifest, lane).await?;
    eprintln!(
        "Automatic trial {}: worker ready after {} ms",
        lane.as_str(),
        launched.elapsed().as_millis()
    );
    // The first cue after launch includes one-time graph and cache setup that
    // differs by backend; score only warm cues.
    crate::completion::sample(&endpoint, &manifest.model.id).await?;
    let before = automatic::resources();
    let started = Instant::now();
    crate::completion::calibration_sample(&endpoint, &manifest.model.id).await?;
    let first = started.elapsed();
    let second = Instant::now();
    crate::completion::sample(&endpoint, &manifest.model.id).await?;
    let latency = first.max(second.elapsed());
    let after = automatic::resources();
    Ok((
        endpoint,
        Trial {
            backend: lane,
            latency_ms: latency.as_millis() as u64,
            private_mib: after.map(|v| v.0),
            cpu_ms: before.zip(after).map(|(a, b)| b.1.saturating_sub(a.1)),
        },
    ))
}

pub(crate) async fn ensure_automatic(
    paths: &HyMtInstallPaths,
    runtime: &ManagedLocalRuntimeConfig,
    manifest: &EngineManifest,
    timeout: Duration,
    progress: &(dyn Fn(String) + Send + Sync),
    force_calibration: bool,
    defer: bool,
) -> Result<String, String> {
    #[cfg(feature = "setup-drill")]
    if crate::setup_drill::engine_mode() == "stall-calibration" {
        progress("Automatic trial: 1/2".into());
        return std::future::pending().await;
    }
    let deadline = Instant::now() + timeout;
    if cpu_locked() {
        return readiness::default_ready(runtime, deadline, timeout, progress).await;
    }
    let key = automatic::fingerprint(paths);
    let cached = automatic::saved(&paths.root, &key);
    let enough_memory = crate::engine_gpu_gate::accelerator_headroom();
    let mut selected = cached.as_ref().map(|r| r.selected);
    if let (Some(lane), false) = (selected, force_calibration) {
        eprintln!("Automatic uses the saved {} selection", lane.as_str());
        if let (Some(result), None) = (&cached, automatic::read(&paths.root, &key)) {
            // Old partitions are reclaimed, so keep a copy in this version's.
            if let Err(err) = automatic::write(&paths.root, result) {
                eprintln!("Could not keep the earlier Automatic measurements: {err}")
            }
        }
    }
    let mut active = None;
    if !defer && enough_memory && (force_calibration || cached.is_none()) {
        if let Some(_guard) = automatic::calibration_lock(&paths.root) {
            let npu_installed = automatic::component_present(paths)
                && crate::snapdragon::device::identity().is_some();
            let mut candidates = Vec::with_capacity(3);
            // Check the low-commit signed worker before sustained CPU/GPU load.
            if npu_installed && !crate::snapdragon::cooling_down(paths) {
                candidates.push(Backend::Npu)
            }
            candidates.push(Backend::Cpu);
            if gpu_candidate(manifest) {
                candidates.push(Backend::Gpu)
            }
            eprintln!(
                "Automatic calibration candidates: {candidates:?} (NPU runtime installed: {}, cooling down: {})",
                npu_installed,
                npu_installed && crate::snapdragon::cooling_down(paths)
            );
            progress("Checking Automatic translation performance...".into());
            let mut trials = Vec::new();
            let calibration = Instant::now();
            let budget = deadline.min(Instant::now() + Duration::from_secs(45));
            let expected = candidates.len()
                + usize::from(npu_installed && !candidates.contains(&Backend::Npu));
            let count = candidates.len();
            for (index, lane) in candidates.into_iter().enumerate() {
                if budget.saturating_duration_since(Instant::now()) < Duration::from_secs(2) {
                    break;
                }
                progress(format!("Automatic trial: {}/{count}", index + 1));
                shutdown_owned();
                active = None;
                // OpenCL sometimes needs 15 s to upload the model on an otherwise healthy Adreno.
                let allowance = Duration::from_secs(if lane == Backend::Gpu { 22 } else { 12 });
                let limit = budget.min(Instant::now() + allowance);
                match timeout_at(limit, trial(paths, runtime, manifest, lane)).await {
                    Ok(Ok((endpoint, result))) => {
                        eprintln!("{}", result.log_line());
                        trials.push(result);
                        active = Some((lane, endpoint));
                        if automatic::settled(&trials) {
                            eprintln!("Automatic comparison ended early: NPU within budget");
                            break;
                        }
                    }
                    Ok(Err(error)) => {
                        shutdown_owned();
                        eprintln!("Automatic trial {} failed: {error}", lane.as_str());
                        if lane == Backend::Npu && crate::engine_gpu_gate::accelerator_headroom() {
                            crate::snapdragon::quarantine(paths);
                        }
                    }
                    Err(_) => {
                        shutdown_owned();
                        eprintln!(
                            "Automatic trial {} exceeded the measurement budget",
                            lane.as_str()
                        );
                    }
                }
            }
            if let Some(winner) = automatic::select(&trials) {
                eprintln!(
                    "Automatic selected {} after {} of {expected} trials in {} ms",
                    winner.as_str(),
                    trials.len(),
                    calibration.elapsed().as_millis()
                );
                selected = Some(winner);
                if let Err(err) = automatic::write(
                    &paths.root,
                    &ResultSet {
                        fingerprint: key,
                        selected: winner,
                        retry_after: (trials.len() < expected && !automatic::settled(&trials))
                            .then(|| automatic::unix_seconds() + 3600),
                        trials,
                    },
                ) {
                    eprintln!("Could not save Automatic measurements: {err}")
                }
            }
        }
    }
    if let Some((lane, endpoint)) = active {
        if Some(lane) == selected {
            return Ok(endpoint);
        }
        shutdown_owned();
    }
    // An interrupted comparison has not disproved the signed worker. Preserve
    // the previous offline NPU readiness path when no measurement was usable.
    progress("Automatic: starting".into());
    let preferred = selected.or_else(|| {
        (enough_memory
            && automatic::component_present(paths)
            && crate::snapdragon::device::identity().is_some()
            && !crate::snapdragon::cooling_down(paths))
        .then_some(Backend::Npu)
    });
    if let Some(lane) = preferred {
        if lane == Backend::Cpu
            || (enough_memory && (lane != Backend::Npu || !crate::snapdragon::cooling_down(paths)))
        {
            let checked = async {
                let endpoint = launch(paths, runtime, manifest, lane).await?;
                crate::completion::sample(&endpoint, &manifest.model.id).await?;
                Ok::<_, String>(endpoint)
            };
            if let Ok(Ok(endpoint)) = timeout_at(
                deadline.min(
                    Instant::now()
                        + Duration::from_secs(if lane == Backend::Gpu { 32 } else { 18 }),
                ),
                checked,
            )
            .await
            {
                return Ok(endpoint);
            }
            shutdown_owned();
            if lane == Backend::Npu {
                crate::snapdragon::quarantine(paths);
            }
            if lane == Backend::Gpu {
                lock_cpu();
                progress(crate::inference_health::CPU_LOCK_EVENT.into());
            }
        }
    }
    readiness::default_ready(runtime, deadline, timeout, progress).await
}
