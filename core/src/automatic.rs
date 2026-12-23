//! Persist only measurements of authored probes. Never store user cues.
use crate::hy_mt_paths::HyMtInstallPaths;
use crate::{engine_gpu_gate, snapdragon};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Backend {
    Cpu,
    Gpu,
    Npu,
}

impl Backend {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Cpu => "cpu",
            Self::Gpu => "gpu",
            Self::Npu => "npu",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Trial {
    pub backend: Backend,
    pub latency_ms: u64,
    pub private_mib: Option<u64>,
    pub cpu_ms: Option<u64>,
}

impl Trial {
    /// One stderr line per measured candidate; the app keeps Core stderr in its log.
    pub(crate) fn log_line(&self) -> String {
        let measured = |value: Option<u64>, unit: &str| {
            value.map_or_else(|| "unknown".to_string(), |v| format!("{v} {unit}"))
        };
        format!(
            "Automatic trial {}: latency {} ms, private memory {}, worker CPU {}",
            self.backend.as_str(),
            self.latency_ms,
            measured(self.private_mib, "MiB"),
            measured(self.cpu_ms, "ms"),
        )
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ResultSet {
    pub fingerprint: String,
    pub selected: Backend,
    pub trials: Vec<Trial>,
    /// Retry incomplete comparisons after transient pressure or a failed worker.
    pub retry_after: Option<u64>,
}

pub(crate) fn fingerprint(paths: &HyMtInstallPaths) -> String {
    let mut hash = Sha256::new();
    // A result outlives Core updates, so increment this with any change to the probes,
    // scoring, launch arguments or backend eligibility in code. The manifests cover
    // artifacts and their pins, and the gate covers the Adreno allowlist.
    hash.update(b"automatic-v4");
    hash.update(include_bytes!("../config/engine-manifest.v1.json"));
    hash.update(include_bytes!("../config/snapdragon-htp.v1.json"));
    #[cfg(windows)]
    hash.update(engine_gpu_gate::validated_adreno());
    hash.update(std::env::consts::ARCH);
    hash.update(std::env::var("PROCESSOR_IDENTIFIER").unwrap_or_default());
    hash.update(crate::engine_launch::available_cores().to_le_bytes());
    #[cfg(windows)]
    hash.update(windows_version::OsVersion::current().build.to_le_bytes());
    for gpu in engine_gpu_gate::adapters() {
        hash.update(gpu);
    }
    hash.update(snapdragon::device::identity().unwrap_or_default());
    hash.update([component_present(paths) as u8]);
    crate::sha256::encode_hex(&hash.finalize().into())
}

pub(crate) fn unix_seconds() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

pub(crate) fn component_present(paths: &HyMtInstallPaths) -> bool {
    snapdragon::directory(paths)
        .join("llama-server.exe")
        .is_file()
}

/// A result for this key, even one whose retry is due.
fn stored(root: &Path, key: &str) -> Option<ResultSet> {
    let path = root.join("automatic-profile.v1.json");
    if fs::metadata(&path).ok()?.len() > 16384 {
        return None;
    }
    let data: ResultSet = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    (data.fingerprint == key && data.trials.iter().any(|t| t.backend == data.selected))
        .then_some(data)
}

fn current(result: &ResultSet) -> bool {
    result.retry_after.is_none_or(|time| unix_seconds() < time)
}

pub(crate) fn read(root: &Path, key: &str) -> Option<ResultSet> {
    stored(root, key).filter(current)
}

/// The usable result for this device: this partition's own, or else the newest one
/// another Core version of the same app measured with identical inputs. A partial
/// result due for a retry hides older ones, so the retry happens.
pub(crate) fn saved(root: &Path, key: &str) -> Option<ResultSet> {
    stored(root, key)
        .or_else(|| {
            crate::storage_partitions::sibling_partitions(root)
                .own
                .iter()
                .find_map(|sibling| stored(sibling, key))
        })
        .filter(current)
}

pub(crate) fn write(root: &Path, data: &ResultSet) -> std::io::Result<()> {
    let staged = root.join(format!("automatic-profile-{}.tmp", std::process::id()));
    use std::io::Write;
    let mut file = File::create_new(&staged)?;
    let result = (|| {
        file.write_all(&serde_json::to_vec(data)?)?;
        drop(file);
        fs::rename(&staged, root.join("automatic-profile.v1.json"))
    })();
    if result.is_err() {
        let _ = fs::remove_file(staged);
    }
    result
}

pub(crate) fn calibration_lock(root: &Path) -> Option<File> {
    let file = File::options()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(root.join("automatic-profile.lock"))
        .ok()?;
    fs2::FileExt::try_lock_exclusive(&file).ok()?;
    Some(file)
}

// A component offer belongs to a client/profile/architecture across Core updates.
// The canonical storage root is formed by storage::resolve_root.
/// Marks that the optional component was offered for one Core version. Each
/// version has its own storage partition, so an upgrade that arrives without
/// the component may offer it once more (#528).
pub(crate) fn offer_path(root: &Path) -> Option<PathBuf> {
    let version = root.parent()?;
    let profile = version.parent()?;
    Some(profile.join(format!(
        ".offered-{}-{}-{}",
        version.file_name()?.to_str()?,
        root.file_name()?.to_str()?,
        snapdragon::DIRECTORY
    )))
}

pub(crate) fn claim(path: &Path) -> bool {
    path.parent()
        .is_some_and(|dir| fs::create_dir_all(dir).is_ok())
        && File::create_new(path).is_ok()
}

// Score the slower of two warm probes. This is not a request timeout.
const WARM_CUE_BUDGET_MS: u64 = 400;

/// An NPU within budget ends the comparison. The CPU lane always uses more worker CPU
/// time. The Adreno GPU uses less, but on the Snapdragon X Elite it has only been
/// measured over budget, and loading it is most of the wait.
pub(crate) fn settled(trials: &[Trial]) -> bool {
    trials
        .iter()
        .any(|t| t.backend == Backend::Npu && t.latency_ms <= WARM_CUE_BUDGET_MS)
}

pub(crate) fn select(trials: &[Trial]) -> Option<Backend> {
    let lightest = trials
        .iter()
        .filter(|t| t.latency_ms <= WARM_CUE_BUDGET_MS)
        .min_by_key(|t| {
            (
                t.cpu_ms.unwrap_or(u64::MAX) / 25,
                t.private_mib.unwrap_or(u64::MAX) / 64,
                t.latency_ms,
            )
        });
    let (winner, reason) = if let Some(trial) = lightest {
        (
            trial,
            "lowest worker CPU, memory, then latency within budget",
        )
    } else {
        // An accelerator must beat the CPU baseline when all lanes are slow.
        let fastest = trials
            .iter()
            .min_by_key(|t| (t.latency_ms, t.backend != Backend::Cpu))?;
        (
            fastest,
            "no backend met budget, fastest latency with CPU winning ties",
        )
    };
    eprintln!(
        "Automatic warm cue budget {WARM_CUE_BUDGET_MS} ms: {} ({reason})",
        winner.backend.as_str()
    );
    Some(winner.backend)
}

#[cfg(windows)]
pub(crate) fn resources() -> Option<(u64, u64)> {
    use windows::Win32::{
        Foundation::{CloseHandle, FILETIME},
        System::{
            ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX},
            Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_VM_READ},
        },
    };
    let pid = crate::hy_mt_runtime::owned_pid()?;
    let handle =
        unsafe { OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid) }.ok()?;
    let mut mem = PROCESS_MEMORY_COUNTERS_EX::default();
    let (mut created, mut exited, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    let ok = unsafe {
        K32GetProcessMemoryInfo(
            handle,
            (&mut mem as *mut PROCESS_MEMORY_COUNTERS_EX).cast(),
            std::mem::size_of_val(&mem) as u32,
        )
        .as_bool()
            && GetProcessTimes(handle, &mut created, &mut exited, &mut kernel, &mut user).is_ok()
    };
    let _ = unsafe { CloseHandle(handle) };
    let ticks = |t: FILETIME| (u64::from(t.dwHighDateTime) << 32) | u64::from(t.dwLowDateTime);
    ok.then_some((
        mem.PrivateUsage as u64 / 1048576,
        (ticks(user) + ticks(kernel)) / 10000,
    ))
}
#[cfg(not(windows))]
pub(crate) fn resources() -> Option<(u64, u64)> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_upgrade_into_a_new_core_version_can_offer_the_component_again() {
        let profile = Path::new("C:/store/sub1/production");
        let old = offer_path(&profile.join("0.3.0").join("aarch64")).unwrap();
        let new = offer_path(&profile.join("0.3.1").join("aarch64")).unwrap();
        assert_eq!(old.parent(), Some(profile));
        assert_eq!(new.parent(), Some(profile));
        assert_ne!(old, new);
        assert_eq!(
            new,
            offer_path(&profile.join("0.3.1").join("aarch64")).unwrap()
        );
    }

    #[test]
    fn cache_replacement_invalidates_changed_inputs_and_expired_partial_results() {
        let dir = std::env::temp_dir().join(format!("meowcal-cache-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let mut measured = ResultSet {
            fingerprint: "driver-a".into(),
            selected: Backend::Cpu,
            retry_after: None,
            trials: vec![Trial {
                backend: Backend::Cpu,
                latency_ms: 10,
                private_mib: None,
                cpu_ms: None,
            }],
        };
        write(&dir, &measured).unwrap();
        assert_eq!(read(&dir, "driver-a").unwrap().selected, Backend::Cpu);
        assert!(read(&dir, "driver-b").is_none());
        measured.retry_after = Some(0);
        write(&dir, &measured).unwrap();
        assert!(read(&dir, "driver-a").is_none());
        measured.retry_after = None;
        measured.selected = Backend::Npu;
        write(&dir, &measured).unwrap();
        assert!(read(&dir, "driver-a").is_none());
        fs::remove_file(dir.join("automatic-profile.v1.json")).unwrap();
        fs::remove_dir(dir).unwrap();
    }

    #[test]
    fn a_core_update_keeps_the_result_until_a_measured_input_changes() {
        let base = std::env::temp_dir().join(format!("meowcal-carry-{}", std::process::id()));
        let partition = |version: &str| base.join("sub1/production").join(version).join("aarch64");
        for version in ["0.3.7", "0.3.8", "0.3.9"] {
            fs::create_dir_all(partition(version)).unwrap();
        }
        let measured = |selected: Backend| ResultSet {
            fingerprint: "driver-a".into(),
            selected,
            retry_after: None,
            trials: vec![trial(selected, 300, 148, 531)],
        };
        let updated = partition("0.3.9");
        write(&partition("0.3.7"), &measured(Backend::Cpu)).unwrap();
        write(&partition("0.3.8"), &measured(Backend::Npu)).unwrap();
        let selected = |key: &str| saved(&updated, key).map(|r| r.selected);
        assert_eq!(selected("driver-a"), Some(Backend::Npu));
        assert_eq!(selected("driver-b"), None);
        write(&updated, &measured(Backend::Gpu)).unwrap();
        assert_eq!(selected("driver-a"), Some(Backend::Gpu));
        let mut partial = measured(Backend::Cpu);
        partial.retry_after = Some(unix_seconds() - 1);
        write(&updated, &partial).unwrap();
        assert_eq!(selected("driver-a"), None);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn only_an_npu_within_budget_ends_the_comparison_early() {
        let mut npu = trial(Backend::Npu, 400, 148, 531);
        assert!(settled(std::slice::from_ref(&npu)));
        npu.latency_ms = 401;
        assert!(!settled(&[npu, trial(Backend::Cpu, 100, 1519, 3000)]));
        assert!(!settled(&[]));
    }

    fn trial(backend: Backend, latency_ms: u64, private_mib: u64, cpu_ms: u64) -> Trial {
        Trial {
            backend,
            latency_ms,
            private_mib: Some(private_mib),
            cpu_ms: Some(cpu_ms),
        }
    }

    #[test]
    fn a_trial_log_line_names_the_backend_and_every_measurement() {
        assert_eq!(
            trial(Backend::Gpu, 1058, 1937, 266).log_line(),
            "Automatic trial gpu: latency 1058 ms, private memory 1937 MiB, worker CPU 266 ms"
        );
        let mut unmeasured = trial(Backend::Cpu, 551, 0, 0);
        unmeasured.private_mib = None;
        unmeasured.cpu_ms = None;
        assert_eq!(
            unmeasured.log_line(),
            "Automatic trial cpu: latency 551 ms, private memory unknown, worker CPU unknown"
        );
    }

    #[test]
    fn warm_budget_is_absolute_and_inclusive() {
        let cpu = trial(Backend::Cpu, 100, 1000, 100);
        let mut npu = trial(Backend::Npu, 400, 200, 10);
        assert_eq!(select(&[cpu.clone(), npu.clone()]), Some(Backend::Npu));
        npu.latency_ms = 401;
        assert_eq!(select(&[cpu, npu]), Some(Backend::Cpu));
    }

    #[test]
    fn missed_budget_prefers_speed_and_cpu_on_a_tie() {
        let mut cpu = trial(Backend::Cpu, 450, 1000, 3000);
        let gpu = trial(Backend::Gpu, 450, 200, 10);
        assert_eq!(select(&[gpu.clone(), cpu.clone()]), Some(Backend::Cpu));
        cpu.latency_ms = 451;
        assert_eq!(select(&[cpu, gpu.clone()]), Some(Backend::Gpu));
        let npu = trial(Backend::Npu, 540, 150, 1);
        assert_eq!(select(&[npu, gpu]), Some(Backend::Gpu));
        assert_eq!(select(&[]), None);
    }

    #[test]
    fn qualifying_trials_prefer_cpu_time_then_memory_then_latency() {
        let cpu = trial(Backend::Cpu, 150, 1400, 3000);
        let npu = trial(Backend::Npu, 300, 148, 500);
        let mut gpu = trial(Backend::Gpu, 200, 1900, 510);
        assert_eq!(select(&[cpu, npu.clone(), gpu.clone()]), Some(Backend::Npu));
        gpu.private_mib = Some(150);
        assert_eq!(select(&[npu.clone(), gpu.clone()]), Some(Backend::Gpu));
        gpu.cpu_ms = None;
        assert_eq!(select(&[gpu, npu]), Some(Backend::Npu));
    }

    #[test]
    fn a_snapdragon_laptop_with_a_faster_cpu_still_selects_the_npu() {
        // Snapdragon X Elite calibration, 2026-12-09: the CPU lane was fastest,
        // but it used about 5x the worker CPU time and 10x the private commit.
        let trials = [
            trial(Backend::Npu, 365, 146, 578),
            trial(Backend::Cpu, 267, 1521, 3204),
            trial(Backend::Gpu, 725, 1940, 218),
        ];
        assert_eq!(select(&trials), Some(Backend::Npu));
    }
}
