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
