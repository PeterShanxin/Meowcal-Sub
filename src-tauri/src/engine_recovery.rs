use crate::config::LocalEngineConfig;
use crate::engine_manifest::EngineManifest;
use crate::hy_mt_runtime::HyMtInstallPaths;
use std::path::{Path, PathBuf};

#[path = "engine_folder.rs"]
pub mod folder;

pub(crate) fn folder_missing(config: &LocalEngineConfig) -> bool {
    config.managed_runtime.as_ref().is_some_and(|runtime| {
        config.managed_cache_root().is_some()
            && !Path::new(&runtime.executable_path).is_file()
            && !Path::new(&runtime.model_path).is_file()
    })
}

pub fn candidate_roots(recorded: Option<&str>, default_root: &Path) -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(recorded) = recorded.map(str::trim).filter(|root| !root.is_empty()) {
        roots.push(PathBuf::from(recorded));
    }
    let default_root = default_root.to_path_buf();
    if !roots.contains(&default_root) {
        roots.push(default_root);
    }
    roots
}

pub fn install_cache_root(config: &LocalEngineConfig) -> Option<String> {
    config
        .managed_cache_root()
        .map(|path| path.to_string_lossy().to_string())
        .filter(|root| volume_exists(Path::new(root)))
        .or_else(|| {
            config
                .engine_cache_root
                .as_deref()
                .map(str::trim)
                .filter(|root| !root.is_empty())
                .map(str::to_string)
                .filter(|root| volume_exists(Path::new(root)))
        })
}

fn volume_exists(root: &Path) -> bool {
    match root.components().next() {
        Some(std::path::Component::Prefix(prefix)) => {
            PathBuf::from(format!("{}\\", prefix.as_os_str().to_string_lossy())).is_dir()
        }
        _ => true,
    }
}

pub fn cache_root_of(paths: &HyMtInstallPaths) -> Option<String> {
    crate::engine_config::core_storage_base(&paths.root)
        .or_else(|| paths.root.parent())
        .map(|root| root.to_string_lossy().to_string())
}

pub fn startup_config(app: &tauri::AppHandle) -> Result<crate::config::AppConfig, String> {
    // Preserve the legacy install paths until the verified Core can import them.
    let core = crate::core_client::register(app);
    let mut config = load_with_engine(app);
    match core {
        Ok(()) => configure_core(app, &mut config)?,
        Err(error) => tracing::warn!(%error, "Core registration failed"),
    }
    Ok(config)
}

fn configure_core(
    app: &tauri::AppHandle,
    config: &mut crate::config::AppConfig,
) -> Result<(), String> {
    let (storage_root, legacy_roots) = storage_roots(app, config)?;
    crate::core_client::configure_storage(storage_root, legacy_roots)?;
    crate::core_client::select_cpu_only(config.translation.local_engine.cpu_only)?;
    if let Some(status) = installed_status() {
        persist_core_status(app, config, status)?;
    }
    Ok(())
}

/// Finishes the startup of a Core that this start could not use, once its
/// program is back.
pub fn connect_core(
    app: &tauri::AppHandle,
    live: &std::sync::Mutex<crate::config::AppConfig>,
) -> Result<(), String> {
    if crate::core_client::is_registered() {
        return Ok(());
    }
    let config = crate::sync_utils::lock_or_recover(live).clone();
    let (storage_root, legacy_roots) = storage_roots(app, &config)?;
    crate::core_client::register_configured(
        app,
        storage_root,
        legacy_roots,
        config.translation.local_engine.cpu_only,
    )?;
    if let Some(status) = installed_status() {
        persist_core_status(app, &mut crate::sync_utils::lock_or_recover(live), status)?;
    }
    Ok(())
}

/// The storage the user chose, if any, and every place an earlier install may be.
fn storage_roots(
    app: &tauri::AppHandle,
    config: &crate::config::AppConfig,
) -> Result<(Option<PathBuf>, Vec<PathBuf>), String> {
    use tauri::Manager;

    let default_root = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("ENGINE_CACHE_PATH: {error}"))?;
    let engine = &config.translation.local_engine;
    let roots = install_roots(engine, &default_root);
    if !folder_missing(engine) {
        return Ok(roots);
    }
    let channel = crate::app_profile::store_core_storage_base()?;
    let current = meowcal_core::storage::resolve_root(
        "sub1",
        crate::core_client::profile(app),
        roots.0.as_deref().or(channel.as_deref()),
    )?;
    let manifest = EngineManifest::shipped().map_err(|e| e.to_string())?;
    Ok(startup_roots(engine, roots, &current, &manifest))
}

pub(crate) type StorageRoots = (Option<PathBuf>, Vec<PathBuf>);

pub(crate) fn install_roots(engine: &LocalEngineConfig, default_root: &Path) -> StorageRoots {
    let mut legacy_roots = candidate_roots(engine.engine_cache_root.as_deref(), default_root);
    if let Some(root) = engine.managed_cache_root() {
        if !legacy_roots.contains(&root) {
            legacy_roots.insert(0, root);
        }
    }
    let selected = install_cache_root(engine).map(PathBuf::from);
    (selected.filter(|root| root != default_root), legacy_roots)
}

fn partitions(current: &Path) -> impl Iterator<Item = PathBuf> {
    let siblings = meowcal_core::storage_partitions::sibling_partitions(current);
    std::iter::once(current.to_owned())
        .chain(siblings.own)
        .chain(siblings.shared)
}

// Core status checks sizes only. Before replacing an unreachable registration,
// verify both inputs that Core can import offline, even from different sources.
fn startup_roots(
    engine: &LocalEngineConfig,
    roots: StorageRoots,
    current: &Path,
    manifest: &EngineManifest,
) -> StorageRoots {
    use meowcal_core::engine_artifact_io::file_matches_blocking;
    let Some(saved) = engine.managed_cache_root() else {
        return roots;
    };
    if let Ok(runtime) = manifest.runtime_for_current_arch() {
        let legacy = roots
            .1
            .iter()
            .flat_map(|base| [base.clone(), base.join("meowcal-sub")]);
        let paths: Vec<_> = partitions(current)
            .chain(legacy)
            .map(|root| HyMtInstallPaths::from_cache_root(root, manifest, runtime))
            .collect();
        let archive = &runtime.archive;
        let model = &manifest.model.artifact;
        if paths
            .iter()
            .any(|p| file_matches_blocking(&p.runtime_archive, archive.size_bytes, &archive.sha256))
            && paths
                .iter()
                .any(|p| file_matches_blocking(&p.model, model.size_bytes, &model.sha256))
        {
            return roots;
        }
    }
    (Some(saved.clone()), vec![saved])
}

/// A failed install or adoption must leave Core watching the original drive.
pub(crate) async fn with_storage(
    roots: StorageRoots,
    operation: impl std::future::Future<Output = Result<(), String>>,
) -> Result<(), String> {
    async fn select((base, sources): StorageRoots) -> Result<StorageRoots, String> {
        tokio::task::spawn_blocking(move || crate::core_client::select_storage_root(base, sources))
            .await
            .map_err(|error| error.to_string())?
    }
    let previous = select(roots).await?;
    let result = operation.await;
    if result.is_err() {
        select(previous).await?;
    }
    result
}

fn installed_status() -> Option<crate::core_client::CoreStatus> {
    crate::core_client::status_blocking()
        .inspect_err(|error| tracing::warn!(%error, "Core unavailable at startup"))
        .ok()
        .filter(|status| status.installed)
}

fn persist_core_status(
    app: &tauri::AppHandle,
    config: &mut crate::config::AppConfig,
    status: crate::core_client::CoreStatus,
) -> Result<(), String> {
    if apply_status(&mut config.translation.local_engine, status)? {
        // Core reports the same record at the next start, so this one can go on.
        crate::config_save::save_or_warn(app, config, "the engine record");
    }
    Ok(())
}

fn apply_status(
    engine: &mut LocalEngineConfig,
    status: crate::core_client::CoreStatus,
) -> Result<bool, String> {
    let runtime = status
        .managed_config
        .ok_or_else(|| "CORE_MANAGED_CONFIG_MISSING".to_string())?;
    let root = crate::engine_config::core_storage_base(&status.storage_root)
        .map(|path| path.to_string_lossy().to_string());
    let changed = engine.managed_runtime.as_ref() != Some(&runtime)
        || engine.model.as_deref() != Some(status.model.as_str())
        || engine.engine_cache_root != root;
    engine.endpoint_url = Some(crate::hy_mt_runtime::endpoint_url(&runtime));
    engine.model = Some(status.model);
    engine.managed_runtime = Some(runtime);
    engine.engine_cache_root = root;
    Ok(changed)
}

pub fn backfill_cache_root(config: &mut LocalEngineConfig) -> bool {
    if config
        .engine_cache_root
        .as_deref()
        .is_some_and(|root| !root.trim().is_empty())
    {
        return false;
    }
    let Some(root) = config.managed_cache_root() else {
        return false;
    };
    config.engine_cache_root = Some(root.to_string_lossy().to_string());
    true
}

fn load_with_engine(app: &tauri::AppHandle) -> crate::config::AppConfig {
    use tauri::Manager;

    let mut config = crate::config_store::load_config(app);
    crate::logging_settings::apply(config.logging.level);
    let default_root = match app.path().app_cache_dir() {
        Ok(root) => root,
        Err(error) => {
            tracing::error!("Cannot resolve the legacy engine cache: {error}");
            return config;
        }
    };
    let changed = if config.translation.local_engine.managed_runtime.is_some() {
        backfill_cache_root(&mut config.translation.local_engine)
    } else {
        add_migration_record(&mut config.translation.local_engine, &default_root)
    };
    if changed {
        if let Err(error) = crate::config_save::save_config(app, &config) {
            tracing::error!("Could not persist the engine migration record: {error}");
        }
    }
    config
}

fn add_migration_record(config: &mut LocalEngineConfig, default_root: &Path) -> bool {
    let manifest = match EngineManifest::shipped() {
        Ok(manifest) => manifest,
        Err(error) => {
            tracing::error!("Cannot read the shared engine manifest: {error}");
            return false;
        }
    };
    let runtime = match manifest.runtime_for_current_arch() {
        Ok(runtime) => runtime,
        Err(error) => {
            tracing::error!("Cannot select the shared engine runtime: {error}");
            return false;
        }
    };
    let recorded = config
        .engine_cache_root
        .as_deref()
        .map(str::trim)
        .filter(|root| !root.is_empty());
    let root = candidate_roots(recorded, default_root)
        .into_iter()
        .find(|root| {
            if recorded.is_some_and(|recorded| Path::new(recorded) == root) {
                return true;
            }
            let paths =
                HyMtInstallPaths::from_cache_root(root.join("meowcal-sub"), &manifest, runtime);
            paths.executable.is_file() || paths.model.is_file() || paths.runtime_archive.is_file()
        });
    let Some(root) = root else { return false };
    let paths = HyMtInstallPaths::from_cache_root(root.join("meowcal-sub"), &manifest, runtime);
    let migration = paths.managed_config(&manifest);
    config.endpoint_url = Some(crate::hy_mt_runtime::endpoint_url(&migration));
    config.model = Some(manifest.model.id.clone());
    config.managed_runtime = Some(migration);
    config.engine_cache_root = Some(root.to_string_lossy().to_string());
    true
}

#[cfg(test)]
#[path = "engine_recovery_tests.rs"]
mod tests;
