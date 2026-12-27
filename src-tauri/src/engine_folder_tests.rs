use super::*;
use std::fs;
use std::io::Write;

#[path = "engine_folder_recovery_tests.rs"]
mod recovery;

#[path = "engine_search_tests.rs"]
mod search;

async fn disconnected(
    saved: &LocalEngineConfig,
    temp: &Path,
    manifest: &EngineManifest,
) -> crate::engine_recovery::StorageRoots {
    let old = saved.managed_cache_root().unwrap();
    let places = crate::engine_recovery::search::Places {
        old,
        volume: temp.join("offline"),
        fixed: vec![temp.join("core"), temp.join("cache")],
        default: temp.join("core"),
        cache: temp.join("cache"),
        profile: "development",
    };
    places
        .scan(manifest)
        .await
        .unwrap()
        .complete
        .into_iter()
        .next()
        .unwrap_or_default()
}

fn candidate(
    saved: &LocalEngineConfig,
    chosen: &Path,
    profile: &str,
    manifest: &EngineManifest,
) -> Result<Candidate, String> {
    candidates(saved, chosen, profile, manifest)?
        .into_iter()
        .next()
        .ok_or("no candidate".into())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
#[ignore = "requires a moved development installation in a disposable MEOWCAL_CORE_TEST_STORAGE"]
async fn locate_real_moved_engine() {
    let moved = PathBuf::from(std::env::var_os("MEOWCAL_CORE_TEST_STORAGE").unwrap());
    let old = moved
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join(moved.file_name().unwrap());
    assert!(!old.exists());
    let temp = temp();
    fs::create_dir_all(&*temp).unwrap();
    let path = temp.join("config.json");
    let state = AppState::default();
    core_client::register_headless(Some(old.clone()), vec![old.clone()]).unwrap();
    let _shutdown = scopeguard::guard((), |_| core_client::shutdown_owned());
    core_client::select_cpu_only(true).unwrap();
    let status = core_client::status().await.unwrap();
    assert!(!status.installed);
    let mut saved = LocalEngineConfig {
        cpu_only: true,
        ..Default::default()
    };
    apply_status(&mut saved, status).unwrap();
    assert!(folder_missing(&saved));
    assert_eq!(
        disconnected(&saved, &temp, &EngineManifest::shipped().unwrap()).await,
        (None, vec![])
    );
    lock_or_recover(&state.config).translation.local_engine = saved.clone();
    config_save::write_atomic(&path, &lock_or_recover(&state.config)).unwrap();
    println!("Old folder absent, installed=false. Locating moved files.");
    let target = path.clone();
    locate(&state, saved, moved.clone(), "development", move |config| {
        config_save::save_to(&target, config, config_save::Provenance::Authoritative)
    })
    .await
    .unwrap();
    let (loaded, _) = crate::config_store::load_durable(&path);
    let engine = loaded.translation.local_engine;
    let ready = core_client::status().await.unwrap();
    assert!(ready.ready);
    assert_eq!(engine.managed_runtime, ready.managed_config);
    assert_eq!(engine.engine_cache_root.as_deref(), moved.to_str());
    assert_eq!(engine.model.as_ref(), Some(&ready.model));
    assert_eq!(engine.endpoint_url, engine.effective_endpoint_url());
    println!("Core ready, four saved fields match. Restarting Core.");
    core_client::restart_owned();
    core_client::register_headless(engine.managed_cache_root(), vec![]).unwrap();
    core_client::select_cpu_only(engine.cpu_only).unwrap();
    let ready = core_client::ready(core_client::READY_TIMEOUT, None)
        .await
        .unwrap();
    assert!(ready.ready);
    let request = core_client::tests::completion_request(&ready.model);
    let response = core_client::complete(request, 90_000).await.unwrap();
    let text = response
        .pointer("/choices/0/message/content")
        .unwrap()
        .as_str()
        .unwrap();
    println!("Restart ready, translation: {text}");
    assert!(text.to_lowercase().contains("clock") && text.to_lowercase().contains("tower"));
}

fn fixture(base: &Path) -> (EngineManifest, HyMtInstallPaths, LocalEngineConfig) {
    let mut manifest = EngineManifest::shipped().unwrap();
    let runtime = manifest.runtime_for_current_arch().unwrap();
    let root = storage::resolve_root("sub1", "development", Some(base)).unwrap();
    let paths = HyMtInstallPaths::from_cache_root(root, &manifest, runtime);
    fs::create_dir_all(&paths.runtime_dir).unwrap();
    fs::create_dir_all(&paths.model_dir).unwrap();
    fs::write(&paths.executable, b"exe").unwrap();
    fs::write(&paths.model, b"model").unwrap();
    let mut zip = zip::ZipWriter::new(fs::File::create(&paths.runtime_archive).unwrap());
    zip.start_file(
        &runtime.executable.relative_path,
        zip::write::SimpleFileOptions::default(),
    )
    .unwrap();
    zip.write_all(b"exe").unwrap();
    drop(zip.finish().unwrap());
    let arch = runtime.architecture;
    let spec = manifest
        .runtimes
        .iter_mut()
        .find(|r| r.architecture == arch)
        .unwrap();
    let hash = |path: &Path| meowcal_core::sha256::digest_file_hex(path).unwrap();
    spec.archive.size_bytes = paths.runtime_archive.metadata().unwrap().len();
    spec.archive.sha256 = hash(&paths.runtime_archive);
    spec.executable.size_bytes = 3;
    spec.executable.sha256 = hash(&paths.executable);
    manifest.model.artifact.size_bytes = 5;
    manifest.model.artifact.sha256 = hash(&paths.model);
    let runtime = paths.managed_config(&manifest);
    let saved = LocalEngineConfig {
        model: Some(manifest.model.id.clone()),
        endpoint_url: Some(crate::hy_mt_runtime::endpoint_url(&runtime)),
        managed_runtime: Some(runtime),
        engine_cache_root: Some(base.to_string_lossy().into_owned()),
        ..Default::default()
    };
    (manifest, paths, saved)
}

fn temp() -> impl std::ops::Deref<Target = PathBuf> {
    scopeguard::guard(
        std::env::temp_dir().join(format!("engine-folder-{}", uuid::Uuid::new_v4())),
        |path| {
            let _ = fs::remove_dir_all(path);
        },
    )
}

#[tokio::test]
async fn moved_base_parent_and_known_children_resolve_without_searching() {
    let temp = temp();
    let old = temp.join("cache");
    let (manifest, paths, saved) = fixture(&old);
    assert!(!folder_missing(&saved));
    let parent = temp.join("other");
    fs::create_dir(&parent).unwrap();
    let new = parent.join("cache");
    fs::rename(&old, &new).unwrap();
    assert!(folder_missing(&saved));
    assert_eq!(disconnected(&saved, &temp, &manifest).await, (None, vec![]));
    let mut lost = saved.clone();
    lost.managed_runtime = None;
    assert!(!folder_missing(&lost));
    assert_eq!(
        super::super::install_cache_root(&lost),
        saved.engine_cache_root
    );
    let root = new.join(paths.root.strip_prefix(&old).unwrap());
    let state = AppState::default();
    for chosen in [
        &new,
        &parent,
        &new.join("sub1"),
        &root,
        &root.join("models"),
        &new.join(paths.model_dir.strip_prefix(&old).unwrap()),
        &new.join(paths.runtime_dir.strip_prefix(&old).unwrap()),
    ] {
        let found = candidate(&saved, chosen, "development", &manifest).unwrap();
        assert_eq!(found.base, new);
        verify(&found, &manifest, &state).await.unwrap();
    }
    assert!(candidate(&saved, &temp, "development", &manifest).is_err());
    assert!(candidate(&saved, &new, "production", &manifest).is_err());
    fs::rename(&new, &old).unwrap();
    assert!(!folder_missing(&saved));
    assert_eq!(
        super::super::install_roots(&saved, &temp.join("default")).0,
        Some(old.clone())
    );
    let other = if cfg!(target_arch = "x86_64") {
        "aarch64"
    } else {
        "x86_64"
    };
    fs::rename(&paths.root, paths.root.with_file_name(other)).unwrap();
    assert!(candidate(&saved, &old, "development", &manifest).is_err());
}

#[tokio::test]
async fn a_moved_base_named_meowcal_sub_survives_reloading_the_record() {
    let temp = temp();
    let base = temp.join("meowcal-sub");
    let (manifest, _, saved) = fixture(&base);
    assert_eq!(saved.managed_cache_root(), Some(base.clone()));
    assert_eq!(
        candidate(&saved, &base, "development", &manifest)
            .unwrap()
            .base,
        base
    );
}

#[tokio::test]
async fn rejects_bad_or_incomplete_files_and_keeps_only_a_verified_model_for_setup() {
    let temp = temp();
    let base = temp.join("cache");
    let (mut manifest, paths, saved) = fixture(&base);
    let found = candidate(&saved, &base, "development", &manifest).unwrap();
    let state = AppState::default();
    fs::write(&paths.model, b"other").unwrap();
    assert_eq!(
        verify(&found, &manifest, &state).await.unwrap_err(),
        "ENGINE_FOLDER_MODEL"
    );
    fs::remove_file(&paths.model).unwrap();
    assert_eq!(
        verify(&found, &manifest, &state).await.unwrap_err(),
        "ENGINE_FOLDER_MODEL"
    );
    assert!(lock_or_recover(&state.setup_model_source).is_none());
    fs::write(&paths.model, b"model").unwrap();
    fs::write(&paths.executable, b"bad").unwrap();
    assert_eq!(
        verify(&found, &manifest, &state).await.unwrap_err(),
        "ENGINE_FOLDER_RUNTIME"
    );
    assert_eq!(
        *lock_or_recover(&state.setup_model_source),
        Some(paths.root.clone())
    );
    fs::remove_file(&paths.runtime_archive).unwrap();
    assert_eq!(
        verify(&found, &manifest, &state).await.unwrap_err(),
        "ENGINE_FOLDER_RUNTIME"
    );
    manifest.requirements.minimum_free_disk_bytes = 0;
    manifest.requirements.minimum_ram_bytes = 0;
    let retry = HyMtInstallPaths::from_cache_root(
        temp.join("retry"),
        &manifest,
        manifest.runtime_for_current_arch().unwrap(),
    );
    let source = lock_or_recover(&state.setup_model_source).clone().unwrap();
    let _lease = storage::Lease::acquire(&retry.root, true, Duration::ZERO)
        .await
        .unwrap();
    storage::import_legacy(&retry, &[source], &manifest, false)
        .await
        .unwrap();
    assert_eq!(fs::read(retry.model).unwrap(), b"model");
    assert!(!retry.runtime_archive.exists());
    fs::remove_dir_all(&paths.root).unwrap();
    assert_eq!(
        verify(&found, &manifest, &state).await.unwrap_err(),
        "ENGINE_FOLDER_ACCESS"
    );
}

#[cfg(windows)]
#[tokio::test]
async fn locked_folder_and_invalid_model_leave_the_record_untouched() {
    use std::os::windows::fs::OpenOptionsExt;
    let temp = temp();
    let old = temp.join("cache");
    let (_, paths, saved) = fixture(&old);
    let moved = temp.join("moved");
    fs::rename(&old, &moved).unwrap();
    let root = moved.join(paths.root.strip_prefix(&old).unwrap());
    let state = AppState::default();
    lock_or_recover(&state.config).translation.local_engine = saved.clone();
    let locked = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .share_mode(0)
        .open(root.join("assets.lock"))
        .unwrap();
    let attempt = || {
        locate(&state, saved.clone(), moved.clone(), "development", |_| {
            panic!("unexpected save")
        })
    };
    assert_eq!(attempt().await.unwrap_err(), "ENGINE_FOLDER_ACCESS");
    drop(locked);
    assert_eq!(attempt().await.unwrap_err(), "ENGINE_FOLDER_MODEL");
    let live = lock_or_recover(&state.config);
    assert_eq!(
        serde_json::to_value(&live.translation.local_engine).unwrap(),
        serde_json::to_value(saved).unwrap()
    );
}
