// The engine is not the only thing running while a subtitle is on screen.
// Capture, preprocessing, Windows OCR and the WebView overlay all run four
// times a second on the same cores. On ARM64 the model layers run on the
// Adreno GPU with the KV cache pinned to the CPU, so the engine's CPU draw is
// smaller but not zero.
//
// llama.cpp left to itself takes what it wants, and measurement showed that is
// the wrong amount in both directions: its unset default was the slowest
// configuration tested, and every core was slower than most of a core. The
// value belongs here rather than in the manifest because it depends on the host
// and the manifest is one embedded document shipped to every machine.

/// Fewest CPU workers used by the GPU launch policy.
///
/// Below this the cap costs more than the contention it avoids: llama.cpp's own
/// default beat every setting under four in the sweep, and a host small enough
/// to reach this floor cannot spare cores anyway.
pub(crate) const MIN_ENGINE_THREADS: usize = 4;

/// Cores kept away from the engine for the rest of the pipeline.
///
/// Capture, preprocessing, Windows OCR, the WebView overlay and the OS all run
/// while a translation is in flight, four times a second.
const RESERVED_CORES: usize = 4;

/// CPU workers for GPU inference, given the host's core count.
///
/// Measured rather than guessed, on a 12-core Snapdragon X Elite - see
/// `docs/evidence/2026-08-05-arm64-engine-thread-sweep.json`. llama.cpp's
/// unset default was the *slowest* configuration tested: 443ms median and
/// 19.3 tok/s against 337ms and 24.8 tok/s at eight threads. Six was faster
/// still on an idle host (298ms, 27.4 tok/s), but its loaded p90 was 3814ms
/// against eight's 377ms, and a subtitle app is judged on the frame where the
/// machine is busy rather than the one where it is not.
///
/// This does not fix the tail. Every setting in that sweep, including this one,
/// still produced calls over fifty seconds under sustained load - which is why
/// the translation slot needs its own deadline rather than a better thread
/// count. See issue #60.
pub(crate) fn worker_threads(available_cores: usize) -> usize {
    available_cores
        .saturating_sub(RESERVED_CORES)
        .max(MIN_ENGINE_THREADS)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Schedule {
    Offload,
    Cpu,
    CpuRecovery,
}

/// Apply ARM64 CPU or layer-offload scheduling to the shipped arguments.
/// An explicit manifest thread count takes precedence.
pub(crate) fn launch_args(
    extra_args: &[String],
    available_cores: usize,
    schedule: Schedule,
) -> Vec<String> {
    let mut args = extra_args.to_vec();
    if !MEASURED_ON_THIS_ARCHITECTURE {
        return args;
    }
    // b10155 dequeues cancellation between logical batches. Its CPU workers
    // also rendezvous inside each graph, even when only one token is pending.
    if schedule != Schedule::Offload {
        args.extend(["--batch-size".into(), "16".into()]);
    }
    if !extra_args.iter().any(|argument| pins_threads(argument)) {
        let threads = match schedule {
            Schedule::Offload => worker_threads(available_cores),
            Schedule::Cpu => {
                worker_threads(available_cores).min(available_cores.saturating_sub(1).max(1))
            }
            Schedule::CpuRecovery => 1,
        };
        args.extend(["--threads".into(), threads.to_string()]);
    }
    if schedule == Schedule::CpuRecovery {
        args.extend(["--no-warmup".into(), "--no-repack".into()]);
    }
    args
}

/// Whether the sweep behind `worker_threads` applies to this host.
///
/// The measurement was taken on a Snapdragon X Elite: twelve physical cores and
/// no SMT, so `available_parallelism` counted physical cores there. On an SMT
/// host it counts logical ones, and "logical minus four" can exceed the physical
/// count outright - an 8-core/16-thread x64 laptop would be handed twelve
/// threads, over-subscribing the very cores this module exists to protect. The
/// evidence file says as much in its own limitations; this is the code agreeing
/// with it rather than extrapolating past it.
const MEASURED_ON_THIS_ARCHITECTURE: bool = cfg!(target_arch = "aarch64");

/// Whether an argument sets the thread count in any of the forms llama.cpp takes.
///
/// `--threads=8` matters as much as `--threads 8`: missing it would append a
/// second thread count, and llama.cpp honours the last one it parses - silently
/// overruling exactly the deliberate choice this check exists to protect.
pub(crate) fn pins_threads(argument: &str) -> bool {
    let name = launch_flag_name(argument);
    name == "--threads" || name == "-t"
}

/// Keep explicit manifest settings, including joined and short forms.
pub(crate) fn limit_prompt_history(args: &mut Vec<String>) {
    if !args
        .iter()
        .any(|arg| matches!(launch_flag_name(arg), "--cache-ram" | "-cram"))
    {
        args.extend(["--cache-ram".into(), "48".into()]);
    }
}

/// The flag portion of a launch argument, before any `=`-joined value, so
/// `--port=1` matches as surely as `--port 1`.
fn launch_flag_name(argument: &str) -> &str {
    argument.split_once('=').map_or(argument, |(name, _)| name)
}

/// llama-server flags set by `hy_mt_runtime::launch_arguments` itself: model,
/// alias, host, port, context size and GPU-layer count. llama.cpp honours the
/// last occurrence of a repeated flag and manifest args are appended after
/// these, so a manifest entry naming one of them would silently override the
/// launcher's ownership - the same hazard `pins_threads` guards, for flags
/// with no honouring check.
const LAUNCHER_OWNED_LAUNCH_FLAGS: &[&str] = &[
    "-m",
    "--model",
    "--alias",
    "--host",
    "--port",
    "-c",
    "--ctx-size",
    "-ngl",
    "--n-gpu-layers",
    "--gpu-layers",
];

/// Flags owned by other policy that per-runtime args must not silently
/// override: the thread count (host-dependent, owned here) and the single
/// request slot (owned by the shared launch policy in the manifest's
/// `extra_args`).
const RUNTIME_FORBIDDEN_EXTRA_FLAGS: &[&str] = &["-t", "--threads", "-np", "--parallel"];

/// Whether a shared `extra_args` entry silently overrides a launcher-owned
/// flag. `--parallel` and `--threads` are legal there by design: the slot
/// policy belongs to those args, and a pinned thread count is honoured above.
pub(crate) fn shared_extra_arg_overrides_launcher(argument: &str) -> bool {
    LAUNCHER_OWNED_LAUNCH_FLAGS.contains(&launch_flag_name(argument))
}

/// Whether a per-runtime `launch_args` entry silently overrides Core-owned
/// launch configuration: launcher-owned flags, the thread count, or the slot
/// count. Per-runtime args are appended last with no honouring check, so the
/// exemptions that shared extra args enjoy do not apply.
pub(crate) fn runtime_arg_overrides_owned_policy(argument: &str) -> bool {
    let name = launch_flag_name(argument);
    LAUNCHER_OWNED_LAUNCH_FLAGS.contains(&name) || RUNTIME_FORBIDDEN_EXTRA_FLAGS.contains(&name)
}

/// The whole per-runtime launch policy contract, checked against the
/// effective launch behaviour rather than descriptive metadata:
///
/// - no empty arguments and no silent overrides of Core-owned flags (above);
/// - `acceleration` is one of the supported labels and agrees with
///   `gpu_layers`, because the launcher applies `-ngl gpu_layers` whatever the
///   label says: "cpu" means zero layers, "gpu"/"vulkan" mean at least one;
/// - on the tested b10155 Adreno runtime, ANY layer offload
///   (`gpu_layers > 0`) requires the KV cache pinned to the CPU. Keyed to the
///   layer count on purpose: an edit that flips the label to "cpu" but forgets
///   the layers would otherwise validate into the measured hang
///   configuration. Scoped to that exact runtime id, so a future runtime that
///   fixes the KV path does not inherit the constraint.
pub(crate) fn validate_runtime_launch_policy(
    runtime: &crate::engine_manifest::RuntimeSpec,
) -> Result<(), String> {
    if runtime
        .launch_args
        .iter()
        .any(|argument| argument.trim().is_empty())
    {
        return Err("runtime launch policy is unsafe or incomplete".to_string());
    }
    if runtime
        .launch_args
        .iter()
        .any(|argument| runtime_arg_overrides_owned_policy(argument))
    {
        return Err("runtime launch policy overrides Core-owned launch configuration".to_string());
    }
    let acceleration_uses_gpu = match runtime.acceleration.as_str() {
        "cpu" => false,
        "gpu" | "vulkan" => true,
        other => {
            return Err(format!(
                "runtime launch policy has unsupported acceleration \"{other}\""
            ));
        }
    };
    if acceleration_uses_gpu != (runtime.gpu_layers > 0) {
        return Err(format!(
            "runtime launch policy is contradictory: acceleration \"{}\" with gpuLayers {}",
            runtime.acceleration, runtime.gpu_layers
        ));
    }
    if runtime.id == crate::engine_manifest::ADRENO_B10155_RUNTIME_ID
        && runtime.gpu_layers > 0
        && !runtime
            .launch_args
            .iter()
            .any(|argument| argument == "--no-kv-offload")
    {
        return Err("Adreno b10155 GPU launch policy requires --no-kv-offload".to_string());
    }
    Ok(())
}

/// Cores this host reports, or zero when it will not say.
///
/// Zero falls through to `MIN_ENGINE_THREADS`, which is the safe direction: an
/// unknown host gets the small cap rather than every core it might have.
pub(crate) fn available_cores() -> usize {
    std::thread::available_parallelism()
        .map(|count| count.get())
        .unwrap_or(0)
}

// available_parallelism reports all 12 host cores even when a Windows
// process is restricted to three. Oversubscribing that mask stalls CPU decode.
pub(crate) fn cpu_parallelism() -> usize {
    let available = available_cores();
    #[cfg(all(windows, target_arch = "aarch64"))]
    {
        use windows::Win32::System::Threading::{GetCurrentProcess, GetProcessAffinityMask};
        let (mut process, mut system) = (0, 0);
        if unsafe { GetProcessAffinityMask(GetCurrentProcess(), &mut process, &mut system) }.is_ok()
            && process != 0
        {
            return available.min(process.count_ones() as usize);
        }
    }
    available
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine_manifest::EngineManifest;

    // The engine is one of several things competing for this machine. Measured
    // on a 12-core Snapdragon X Elite (see
    // docs/evidence/2026-08-05-arm64-engine-thread-sweep.json): llama.cpp's
    // default was the slowest setting tested, and 8 was the only one that also
    // held its loaded p90 near its median.
    #[test]
    fn worker_threads_leave_headroom_for_the_rest_of_the_pipeline() {
        assert_eq!(worker_threads(12), 8);
        assert_eq!(worker_threads(16), 12);
    }

    // Capture, OCR and the overlay still need somewhere to run on a small host,
    // and a thread count of zero or one would be worse than the default.
    #[test]
    fn worker_threads_stay_within_bounds_on_small_and_absurd_hosts() {
        assert_eq!(worker_threads(1), MIN_ENGINE_THREADS);
        assert_eq!(worker_threads(4), MIN_ENGINE_THREADS);
        assert_eq!(worker_threads(0), MIN_ENGINE_THREADS);
        assert!(worker_threads(256) <= 256);
    }

    #[cfg(target_arch = "aarch64")]
    #[test]
    fn launch_args_gain_a_measured_thread_count() {
        let extra = vec![
            "--jinja".to_string(),
            "--parallel".to_string(),
            "1".to_string(),
        ];
        let args = launch_args(&extra, 12, Schedule::Offload);
        assert_eq!(
            args,
            vec!["--jinja", "--parallel", "1", "--threads", "8"]
                .into_iter()
                .map(String::from)
                .collect::<Vec<_>>()
        );
    }

    #[cfg(target_arch = "aarch64")]
    #[test]
    fn ordinary_cpu_scales_to_its_affinity_and_recovery_uses_one_worker() {
        for (cores, expected) in [(12, "8"), (3, "2"), (1, "1")] {
            let normal = launch_args(&[], cores, Schedule::Cpu);
            assert!(normal
                .windows(2)
                .any(|pair| pair == ["--threads", expected]));
            assert!(!normal.iter().any(|arg| arg == "--no-warmup"));
            let recovery = launch_args(&[], cores, Schedule::CpuRecovery);
            assert!(recovery.windows(2).any(|pair| pair == ["--threads", "1"]));
            assert!(recovery
                .windows(2)
                .any(|pair| pair == ["--batch-size", "16"]));
        }
    }

    // The sweep was run on a host with no SMT, where `available_parallelism`
    // counts physical cores. Elsewhere it counts logical ones, and the rule
    // would over-subscribe rather than protect - so llama.cpp's own default,
    // which counts physical cores, is left in place.
    #[cfg(not(target_arch = "aarch64"))]
    #[test]
    fn launch_args_are_untouched_where_the_rule_was_not_measured() {
        let extra = vec!["--jinja".to_string()];
        assert_eq!(launch_args(&extra, 16, Schedule::Offload), extra);
    }

    // The manifest is the authority. A pinned thread count is a deliberate
    // choice for a machine we could not measure, and silently appending a
    // second `--threads` would let llama.cpp pick whichever it parsed last.
    #[test]
    fn a_manifest_that_pins_threads_is_left_alone() {
        for pinned in [
            vec!["--threads".to_string(), "3".to_string()],
            vec!["-t".to_string(), "3".to_string()],
            // llama.cpp accepts the joined form too, and missing it would append
            // a second count that silently wins.
            vec!["--threads=3".to_string()],
            vec!["-t=3".to_string()],
        ] {
            let args = launch_args(&pinned, 12, Schedule::Offload);
            assert_eq!(args, pinned, "{pinned:?} should pass through unchanged");
            assert_eq!(
                args.iter().filter(|a| pins_threads(a)).count(),
                1,
                "{pinned:?} should still carry exactly one thread count"
            );
        }
    }

    #[test]
    fn prompt_history_limit_preserves_explicit_settings() {
        for flag in ["--cache-ram", "-cram"] {
            for pinned in [vec![flag.to_owned(), "0".into()], vec![format!("{flag}=8")]] {
                let mut args = pinned.clone();
                super::limit_prompt_history(&mut args);
                assert_eq!(args, pinned);
            }
        }
    }

    // Asserts what the name says, which is also the part that is true on every
    // architecture: the manifest leaves the thread count to this module. Phrased
    // as "the shipped manifest gains --threads 8" it passed on the aarch64 dev
    // host and failed on CI's x64 runner, where the measured rule deliberately
    // does not apply.
    #[test]
    fn the_shipped_manifest_does_not_pin_threads() {
        let manifest = EngineManifest::shipped().expect("manifest should be valid");
        assert!(!manifest
            .launch
            .extra_args
            .iter()
            .any(|argument| pins_threads(argument)));
    }

    // The host must report something usable; a zero here would silently pin
    // every machine to the floor.
    #[test]
    fn this_host_reports_its_cores() {
        assert!(available_cores() >= 1);
    }
}
