use super::*;
use crate::engine_manifest::Architecture;

#[cfg(not(windows))]
#[test]
fn managed_runtime_cannot_start_without_windows_process_ownership() {
    let runtime = ManagedLocalRuntimeConfig {
        kind: "hy-mt".into(),
        executable_path: "unused-runtime".into(),
        model_path: "unused-model".into(),
        port: 11436,
    };
    assert!(start(&runtime)
        .unwrap_err()
        .starts_with("ENGINE_UNSUPPORTED_PLATFORM:"));
    assert!(owned_pid().is_none());
}

#[test]
fn install_layout_is_stable_and_port_is_local_only() {
    let manifest = EngineManifest::shipped().expect("manifest should be valid");
    let package = manifest
        .runtime_for_current_arch()
        .expect("current architecture should be supported");
    let paths = HyMtInstallPaths::from_cache_root(r"D:\model-cache", &manifest, package);
    let runtime = paths.managed_config(&manifest);
    assert!(paths.model.ends_with(&manifest.model.artifact.file_name));
    assert!(paths.executable.ends_with("llama-server.exe"));
    assert_eq!(endpoint_url(&runtime), "http://127.0.0.1:11436");
    assert!(package.archive.size_bytes > 0);
    assert_eq!(package.archive.sha256.len(), 64);
}
#[test]
fn release_asset_matches_current_windows_architecture() {
    let manifest = EngineManifest::shipped().expect("manifest should be valid");
    let package = manifest
        .runtime_for_current_arch()
        .expect("current architecture should be supported");
    assert!(package.archive.file_name.ends_with(".zip"));
    assert!(package.archive.url.contains(&package.archive.file_name));
    assert!(package.executable.relative_path.ends_with(".exe"));
    assert_eq!(package.gpu_layers, 99);
}
// Manifest contract (arch-independent so CI on either architecture guards
// it): aarch64 is the GPU candidate - full-layer Adreno offload with KV
// pinned to the CPU (`-ngl 99 --no-kv-offload`; plain KV offload hangs on
// the tested b10155 + Adreno/OpenCL combination, measured 2026-08-09) -
// while x64 Vulkan requests full offload with no extra flags.
#[test]
fn runtime_acceleration_contract_per_architecture() {
    let manifest = EngineManifest::shipped().expect("manifest should be valid");
    let aarch64 = manifest
        .runtime_for(Architecture::Aarch64)
        .expect("aarch64 runtime should exist");
    assert_eq!(aarch64.acceleration, "gpu");
    assert_eq!(aarch64.gpu_layers, 99);
    assert_eq!(aarch64.launch_args, vec!["--no-kv-offload".to_string()]);
    let x64 = manifest
        .runtime_for(Architecture::X86_64)
        .expect("x86_64 runtime should exist");
    assert_eq!(x64.acceleration, "vulkan");
    assert_eq!(x64.gpu_layers, 99);
    assert!(x64.launch_args.is_empty());
}
// The exact argument vector handed to llama-server carries `-ngl 99` and
// the runtime-specific tail for aarch64 on a validated host, and never
// leaks `--no-kv-offload` into the x64 line.
#[test]
fn launch_arguments_forward_runtime_specific_args() {
    let manifest = EngineManifest::shipped().expect("manifest should be valid");
    let aarch64 = manifest
        .runtime_for(Architecture::Aarch64)
        .expect("aarch64 runtime should exist");
    let x64 = manifest
        .runtime_for(Architecture::X86_64)
        .expect("x86_64 runtime should exist");
    let runtime = ManagedLocalRuntimeConfig {
        kind: "hy-mt".to_string(),
        executable_path: r"C:\engines\llama-server.exe".to_string(),
        model_path: r"C:\models\HY-MT1.5-1.8B-Q4_K_M.gguf".to_string(),
        port: 11436,
    };
    let aarch64_policy = effective_launch_policy(aarch64, true, false);
    assert_eq!(aarch64_policy.backend, Backend::Gpu);
    let aarch64_args = launch_arguments(
        &runtime,
        &manifest,
        &aarch64_policy,
        "11436",
        Schedule::Offload,
    );
    assert!(aarch64_args.windows(2).any(|pair| pair == ["-ngl", "99"]));
    assert!(aarch64_args.contains(&"--no-kv-offload".to_string()));
    // The runtime-specific flag must come after the shared manifest args.
    let no_kv = aarch64_args
        .iter()
        .position(|arg| arg == "--no-kv-offload")
        .expect("no-kv-offload should be present");
    let jinja = aarch64_args
        .iter()
        .position(|arg| arg == "--jinja")
        .expect("manifest jinja arg should be present");
    assert!(no_kv > jinja);
    let x64_args = launch_arguments(
        &runtime,
        &manifest,
        &effective_launch_policy(x64, true, false),
        "11436",
        Schedule::Offload,
    );
    assert!(!x64_args.contains(&"--no-kv-offload".to_string()));
    assert!(x64_args.windows(2).any(|pair| pair == ["-ngl", "99"]));
}
// The compatibility decision, arch-independent: each runtime gets its GPU
// policy only where its gate allows it and no CPU override applies; anything
// else, and the startup fallback, get exactly the CPU policy (`-ngl 0`, no
// runtime-specific flags).
#[test]
fn effective_policy_gates_the_adreno_gpu_path() {
    let manifest = EngineManifest::shipped().expect("manifest should be valid");
    let aarch64 = manifest
        .runtime_for(Architecture::Aarch64)
        .expect("aarch64 runtime should exist");
    let x64 = manifest
        .runtime_for(Architecture::X86_64)
        .expect("x86_64 runtime should exist");

    let validated = effective_launch_policy(aarch64, true, false);
    assert_eq!(validated.offload_layers, 99);
    assert_eq!(validated.launch_args, vec!["--no-kv-offload".to_string()]);
    assert_eq!(validated.backend, Backend::Gpu);

    for (adreno_validated, force_cpu) in [(false, false), (true, true), (false, true)] {
        let policy = effective_launch_policy(aarch64, adreno_validated, force_cpu);
        assert_eq!(policy.offload_layers, 0, "{adreno_validated}/{force_cpu}");
        assert!(
            policy.launch_args.is_empty(),
            "{adreno_validated}/{force_cpu}"
        );
        assert_eq!(
            policy.backend,
            Backend::Cpu,
            "{adreno_validated}/{force_cpu}"
        );
    }

    let discrete = effective_launch_policy(x64, true, false);
    assert_eq!(discrete.offload_layers, 99);
    assert!(discrete.launch_args.is_empty());
    assert_eq!(discrete.backend, Backend::Gpu);

    // No discrete GPU (integrated only, or no Vulkan device) and the recovery
    // lock both mean CPU, and the status must say so.
    for (discrete_present, force_cpu) in [(false, false), (true, true), (false, true)] {
        let policy = effective_launch_policy(x64, discrete_present, force_cpu);
        assert_eq!(policy.offload_layers, 0, "{discrete_present}/{force_cpu}");
        assert_eq!(
            policy.backend,
            Backend::Cpu,
            "{discrete_present}/{force_cpu}"
        );
    }
}
// A gated-out or fallback CPU launch must produce the CPU argument line:
// zero layers and no KV constraint, so the engine runs the pre-GPU CPU
// configuration rather than a half-GPU one.
#[test]
fn cpu_policy_produces_the_cpu_launch_line() {
    let manifest = EngineManifest::shipped().expect("manifest should be valid");
    let aarch64 = manifest
        .runtime_for(Architecture::Aarch64)
        .expect("aarch64 runtime should exist");
    let runtime = ManagedLocalRuntimeConfig {
        kind: "hy-mt".to_string(),
        executable_path: r"C:\engines\llama-server.exe".to_string(),
        model_path: r"C:\models\HY-MT1.5-1.8B-Q4_K_M.gguf".to_string(),
        port: 11436,
    };
    let policy = effective_launch_policy(aarch64, false, false);
    let args = launch_arguments(&runtime, &manifest, &policy, "11436", Schedule::Cpu);
    assert!(args.windows(2).any(|pair| pair == ["-ngl", "0"]));
    if cfg!(target_arch = "aarch64") {
        assert!(args.windows(2).any(|pair| pair == ["--batch-size", "16"]));
        assert!(args.contains(&"--threads".to_string()));
    } else {
        assert!(!args.iter().any(|arg| arg == "--batch-size"));
    }
    assert!(!args.contains(&"--no-kv-offload".to_string()));
    let recovery = launch_arguments(&runtime, &manifest, &policy, "11436", Schedule::CpuRecovery);
    assert!(!recovery.iter().any(|arg| arg == "--cache-ram"));
}

#[test]
fn validated_gpu_keeps_normal_policy_and_gets_measured_startup_headroom() {
    let manifest = EngineManifest::shipped().expect("manifest should be valid");
    let aarch64 = manifest
        .runtime_for(Architecture::Aarch64)
        .expect("aarch64 runtime should exist");
    let policy = effective_launch_policy(aarch64, true, false);
    let started = Instant::now();
    let deadline = started + Duration::from_secs(90);

    let attempt_deadline = readiness_deadline(deadline, started, policy.backend);

    assert_eq!(policy.backend, Backend::Gpu);
    assert_eq!(attempt_deadline, started + Duration::from_secs(45));
}

#[test]
fn failed_gpu_switches_to_cpu_with_remaining_time_under_one_deadline() {
    let manifest = EngineManifest::shipped().expect("manifest should be valid");
    let aarch64 = manifest
        .runtime_for(Architecture::Aarch64)
        .expect("aarch64 runtime should exist");
    let started = Instant::now();
    let deadline = started + Duration::from_secs(90);
    let gpu_deadline = readiness_deadline(deadline, started, Backend::Gpu);
    let cpu_policy = effective_launch_policy(aarch64, true, true);
    let cpu_deadline = readiness_deadline(deadline, gpu_deadline, cpu_policy.backend);

    assert_eq!(cpu_policy.offload_layers, 0);
    assert_eq!(cpu_policy.backend, Backend::Cpu);
    assert_eq!(cpu_deadline, deadline);
    assert_eq!(
        cpu_deadline.saturating_duration_since(gpu_deadline),
        Duration::from_secs(45)
    );
    assert_eq!(
        deadline.saturating_duration_since(started),
        Duration::from_secs(90)
    );
}

#[test]
fn short_gpu_budget_is_split_and_cpu_only_paths_keep_the_full_deadline() {
    let manifest = EngineManifest::shipped().expect("manifest should be valid");
    let aarch64 = manifest
        .runtime_for(Architecture::Aarch64)
        .expect("aarch64 runtime should exist");
    let x64 = manifest
        .runtime_for(Architecture::X86_64)
        .expect("x86_64 runtime should exist");
    let started = Instant::now();
    let deadline = started + Duration::from_secs(20);

    let gpu_deadline = readiness_deadline(deadline, started, Backend::Gpu);
    let unvalidated_arm = effective_launch_policy(aarch64, false, false);
    let integrated_x64 = effective_launch_policy(x64, false, false);
    let discrete_x64 = effective_launch_policy(x64, true, false);
    let cpu_deadline = readiness_deadline(deadline, started, unvalidated_arm.backend);
    let x64_cpu_deadline = readiness_deadline(deadline, started, integrated_x64.backend);
    let x64_gpu_deadline = readiness_deadline(deadline, started, discrete_x64.backend);

    assert_eq!(gpu_deadline, started + Duration::from_secs(10));
    assert_eq!(
        deadline.saturating_duration_since(gpu_deadline),
        Duration::from_secs(10)
    );
    assert_eq!(unvalidated_arm.offload_layers, 0);
    assert_eq!(cpu_deadline, deadline);
    assert_eq!(integrated_x64.offload_layers, 0);
    assert_eq!(x64_cpu_deadline, deadline);
    assert_eq!(x64_gpu_deadline, gpu_deadline);
}

// A GPU engine that turns healthy late in its window still gets time to
// translate the sample, and the sample never runs past the overall deadline.
#[test]
fn gpu_sample_gets_its_own_budget_inside_the_overall_deadline() {
    let started = Instant::now();
    let deadline = started + Duration::from_secs(90);
    let gpu_deadline = readiness_deadline(deadline, started, Backend::Gpu);

    let early = started + Duration::from_secs(5);
    assert_eq!(
        gpu_sample_deadline(deadline, gpu_deadline, early),
        gpu_deadline
    );

    let late = gpu_deadline - Duration::from_secs(1);
    assert_eq!(
        gpu_sample_deadline(deadline, gpu_deadline, late),
        late + Duration::from_secs(15)
    );

    let short = started + Duration::from_secs(20);
    let short_gpu = readiness_deadline(short, started, Backend::Gpu);
    assert_eq!(gpu_sample_deadline(short, short_gpu, short_gpu), short);
}

#[test]
fn occupied_preferred_port_selects_another_loopback_port() {
    let occupied =
        TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("fixture listener should bind");
    let preferred = occupied
        .local_addr()
        .expect("fixture address should be available")
        .port();
    let selected = select_loopback_port(preferred).expect("fallback port should be selected");
    assert_ne!(selected, preferred);
    assert!(TcpListener::bind((Ipv4Addr::LOCALHOST, preferred)).is_err());
}

#[test]
fn automatic_backend_preserves_api_1_status_and_launch_arguments() {
    let manifest = EngineManifest::shipped().unwrap();
    let aarch64 = manifest.runtime_for(Architecture::Aarch64).unwrap();
    let x64 = manifest.runtime_for(Architecture::X86_64).unwrap();
    let paths = HyMtInstallPaths::from_cache_root("fixture", &manifest, aarch64);
    let runtime = paths.managed_config(&manifest);
    for (backend, spec, wire, layers, tail) in [
        (Backend::Cpu, aarch64, "cpu", "0", &[][..]),
        (Backend::Gpu, aarch64, "gpu", "99", &["--no-kv-offload"][..]),
        (Backend::Gpu, x64, "gpu", "99", &["--device", "Vulkan0"][..]),
        (
            Backend::Npu,
            aarch64,
            "npu",
            "99",
            &[
                "--device",
                "HTP0",
                "--fit",
                "off",
                "--offline",
                "--cors-origins",
                "localhost",
            ][..],
        ),
    ] {
        let policy = automatic_runtime::automatic_launch_policy(spec, backend);
        let acceleration = policy.backend;
        assert_eq!(
            serde_json::json!({"acceleration": acceleration}),
            serde_json::json!({"acceleration": wire})
        );
        let args = launch_arguments(
            &runtime,
            &manifest,
            &policy,
            "11436",
            launch_schedule(&policy),
        );
        let mut expected = [
            "-m",
            &runtime.model_path,
            "--alias",
            &manifest.model.id,
            "--host",
            &manifest.launch.host,
            "--port",
            "11436",
            "-c",
            &manifest.launch.context_size.to_string(),
            "-ngl",
            layers,
        ]
        .map(str::to_owned)
        .to_vec();
        expected.extend(manifest.launch.extra_args.iter().cloned());
        if cfg!(target_arch = "aarch64") {
            let threads = if backend == Backend::Cpu {
                expected.extend(["--batch-size".into(), "16".into()]);
                let cores = crate::engine_launch::cpu_parallelism();
                cores
                    .saturating_sub(4)
                    .max(4)
                    .min(cores.saturating_sub(1).max(1))
            } else {
                crate::engine_launch::available_cores()
                    .saturating_sub(4)
                    .max(4)
            };
            expected.extend(["--threads".into(), threads.to_string()]);
        }
        expected.extend(tail.iter().map(|arg| (*arg).to_owned()));
        if cfg!(all(windows, target_arch = "aarch64"))
            && matches!(backend, Backend::Cpu | Backend::Npu)
        {
            expected.extend(["--cache-ram".into(), "48".into()]);
        }
        assert_eq!(args, expected, "{backend:?} / {}", spec.id);
    }
}

#[test]
fn only_the_primary_cpu_worker_defaults_to_a_short_openmp_wait() {
    let wait = |primary| {
        let command = worker_command(std::path::Path::new("bin/worker"), primary).unwrap();
        let mut env = command.get_envs();
        env.find_map(|(k, v)| (k == "KMP_BLOCKTIME").then(|| v.unwrap().to_owned()))
    };
    for primary in [None, Some(Backend::Npu), Some(Backend::Gpu)] {
        assert_eq!(wait(primary), None);
    }
    let inherited = ["KMP_BLOCKTIME", "OMP_WAIT_POLICY"].map(std::env::var_os);
    let short = cfg!(all(windows, target_arch = "aarch64")) && inherited == [None, None];
    assert_eq!(wait(Some(Backend::Cpu)), short.then(|| "1".into()));
}
