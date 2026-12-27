//! Locate a moved installation without starting an online install.
use super::{apply_status, folder_missing, EngineManifest, HyMtInstallPaths, LocalEngineConfig};
use crate::{
    app_state::AppState, config::AppConfig, config_save, core_client, sync_utils::lock_or_recover,
};
use meowcal_core::{engine_artifact_io::file_matches, storage};
use std::path::{Path, PathBuf};
use std::time::Duration;

#[tauri::command]
pub async fn locate_engine_folder(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    folder: PathBuf,
) -> Result<(), String> {
    let _search = state.recovery.worker.lock().await;
    let _maintenance = state
        .session_lifecycle
        .try_lock_for_maintenance(|| state.is_translation_running())?;
    let config = state.loaded_config().await?;
    let result = locate(
        &state,
        config.translation.local_engine,
        folder,
        core_client::profile(&app),
        move |next| config_save::save_config(&app, next),
    )
    .await;
    if result.is_err() {
        state.recovery.retry();
    }
    result
}

struct Candidate {
    base: PathBuf,
    paths: HyMtInstallPaths,
}

fn candidates(
    saved: &LocalEngineConfig,
    chosen: &Path,
    profile: &str,
    manifest: &EngineManifest,
) -> Result<Vec<Candidate>, String> {
    use meowcal_core::storage_partitions::CLIENTS;
    storage::validate_absolute(chosen).map_err(|_| "ENGINE_FOLDER_UNKNOWN")?;
    if !chosen.try_exists().map_err(|_| "ENGINE_FOLDER_ACCESS")? {
        return Err("ENGINE_FOLDER_UNKNOWN".into());
    }
    let old = saved.managed_cache_root().ok_or("ENGINE_FOLDER_UNKNOWN")?;
    let runtime = manifest
        .runtime_for_current_arch()
        .map_err(|e| e.to_string())?;
    let mut bases = vec![chosen.to_owned()];
    if let Some(name) = old.file_name() {
        bases.push(chosen.join(name));
    }
    // A known child can be the client, profile, version, architecture, or
    // one of the two asset directories. Never enumerate the user's folder.
    for parent in chosen.ancestors().skip(1).take(6) {
        let Ok(relative) = chosen.strip_prefix(parent) else {
            continue;
        };
        if relative.starts_with("meowcal-sub")
            || relative.starts_with(profile)
            || CLIENTS.iter().any(|client| relative.starts_with(client))
        {
            bases.push(parent.to_owned());
        }
    }
    let mut found = Vec::new();
    for base in bases {
        let current = storage::resolve_root("sub1", profile, Some(&base))?;
        let layouts: Vec<_> = super::partitions(&current)
            .chain([base.join("meowcal-sub")])
            .filter(|root| {
                crate::engine_config::core_storage_base(root).is_none_or(|actual| actual == base)
            })
            .map(|root| HyMtInstallPaths::from_cache_root(root, manifest, runtime))
            .collect();
        if chosen.starts_with(&base)
            && !layouts.iter().any(|paths| {
                paths.model_dir.starts_with(chosen) || paths.runtime_dir.starts_with(chosen)
            })
        {
            continue;
        }
        for paths in layouts {
            if paths.model_dir.is_dir()
                || paths.runtime_dir.is_dir()
                || paths.runtime_archive.is_file()
            {
                found.push(Candidate {
                    base: base.clone(),
                    paths,
                });
            }
        }
    }
    found.sort_by_key(|candidate| {
        let paths = &candidate.paths;
        !paths.model_dir.starts_with(chosen) && !paths.runtime_dir.starts_with(chosen)
    });
    Ok(found)
}

async fn verified_candidate(
    choices: Vec<Candidate>,
    manifest: &EngineManifest,
    state: &AppState,
) -> Result<Candidate, String> {
    let mut failure = None;
    for candidate in choices {
        match verify(&candidate, manifest, state).await {
            Ok(()) => return Ok(candidate),
            Err(error) => {
                failure.get_or_insert(error);
            }
        }
    }
    if lock_or_recover(&state.setup_model_source).is_some() {
        return Err("ENGINE_FOLDER_RUNTIME".into());
    }
    Err(failure.unwrap_or_else(|| "ENGINE_FOLDER_UNKNOWN".into()))
}

pub(crate) async fn setup_model(state: &AppState, manifest: &EngineManifest) -> Option<PathBuf> {
    let root = lock_or_recover(&state.setup_model_source).clone()?;
    let _lease = super::search::source_lock(root.clone()).await?;
    let paths = HyMtInstallPaths::from_cache_root(
        &root,
        manifest,
        manifest.runtime_for_current_arch().ok()?,
    );
    let model = &manifest.model.artifact;
    if file_matches(&paths.model, model.size_bytes, &model.sha256)
        .await
        .unwrap_or(false)
    {
        return Some(root);
    }
    let mut source = lock_or_recover(&state.setup_model_source);
    if source.as_ref() == Some(&root) {
        *source = None;
    }
    None
}

pub(super) async fn chosen_archive(state: &AppState, manifest: &EngineManifest) -> Option<PathBuf> {
    let root = lock_or_recover(&state.recovery.chosen_archive).clone()?;
    let _lease = super::search::source_lock(root.clone()).await?;
    let runtime = manifest.runtime_for_current_arch().ok()?;
    let paths = HyMtInstallPaths::from_cache_root(&root, manifest, runtime);
    let archive = &runtime.archive;
    file_matches(&paths.runtime_archive, archive.size_bytes, &archive.sha256)
        .await
        .ok()?
        .then_some(root)
}

async fn verify(
    candidate: &Candidate,
    manifest: &EngineManifest,
    state: &AppState,
) -> Result<(), String> {
    let paths = &candidate.paths;
    writable(paths).await?;
    let _lease = storage::Lease::acquire(&paths.root, false, Duration::ZERO)
        .await
        .map_err(|_| "ENGINE_FOLDER_ACCESS")?;
    if let Ok(runtime) = manifest.runtime_for_current_arch() {
        let archive = &runtime.archive;
        if file_matches(&paths.runtime_archive, archive.size_bytes, &archive.sha256)
            .await
            .unwrap_or(false)
        {
            *lock_or_recover(&state.recovery.chosen_archive) = Some(paths.root.clone());
        }
    }
    let model = &manifest.model.artifact;
    if !file_matches(&paths.model, model.size_bytes, &model.sha256)
        .await
        .map_err(|_| "ENGINE_FOLDER_ACCESS")?
    {
        return Err("ENGINE_FOLDER_MODEL".into());
    }
    if storage::verify_runtime(paths, manifest).await.is_err() {
        *lock_or_recover(&state.setup_model_source) = Some(paths.root.clone());
        return Err("ENGINE_FOLDER_RUNTIME".into());
    }
    Ok(())
}

async fn writable(paths: &HyMtInstallPaths) -> Result<(), String> {
    let probe = paths.root.join(format!(".write-{}", uuid::Uuid::new_v4()));
    let file = tokio::fs::File::create_new(&probe)
        .await
        .map_err(|_| "ENGINE_FOLDER_ACCESS")?;
    drop(file);
    tokio::fs::remove_file(probe)
        .await
        .map_err(|_| "ENGINE_FOLDER_ACCESS")?;
    Ok(())
}

async fn locate(
    state: &AppState,
    saved: LocalEngineConfig,
    chosen: PathBuf,
    profile: &'static str,
    persist: impl FnOnce(&AppConfig) -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    *lock_or_recover(&state.setup_model_source) = None;
    *lock_or_recover(&state.recovery.chosen_archive) = None;
    let manifest = EngineManifest::shipped().map_err(|e| e.to_string())?;
    let (choices, manifest, saved) = tokio::task::spawn_blocking(move || {
        if !folder_missing(&saved) {
            return Err("ENGINE_FOLDER_CHANGED".to_string());
        }
        candidates(&saved, &chosen, profile, &manifest).map(|found| (found, manifest, saved))
    })
    .await
    .map_err(|e| e.to_string())??;
    let candidate = verified_candidate(choices, &manifest, state).await?;
    *lock_or_recover(&state.setup_model_source) = None;
    let legacy = candidate
        .paths
        .root
        .ends_with("meowcal-sub")
        .then_some(candidate.paths.root)
        .into_iter()
        .collect();
    let (_send, mut cancel) = tokio::sync::oneshot::channel();
    adopt(
        state,
        saved,
        (Some(candidate.base), legacy),
        &mut cancel,
        persist,
    )
    .await
}

pub(super) async fn adopt(
    state: &AppState,
    saved: LocalEngineConfig,
    roots: super::StorageRoots,
    cancel: &mut tokio::sync::oneshot::Receiver<()>,
    persist: impl FnOnce(&AppConfig) -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    super::with_storage(roots, async {
        tokio::select! {
            biased;
            _ = cancel => Err("ENGINE_REPAIR_CANCELLED".into()),
            result = async {
                let status = core_client::ready(core_client::READY_TIMEOUT, None).await?;
                if !status.ready { return Err("ENGINE_NOT_READY".into()); }
                save_status(state, saved, status, false, persist).await
            } => result,
        }
    })
    .await
}

/// A concurrent settings edit owns everything except the four registration fields.
pub(crate) async fn save_status(
    state: &AppState,
    saved: LocalEngineConfig,
    status: core_client::CoreStatus,
    setup: bool,
    persist: impl FnOnce(&AppConfig) -> Result<(), String>,
) -> Result<(), String> {
    let _save = state.settings_save.lock().await;
    tokio::task::block_in_place(|| {
        let mut current = lock_or_recover(&state.config);
        let engine = &current.translation.local_engine;
        if engine.managed_runtime != saved.managed_runtime
            || engine.engine_cache_root != saved.engine_cache_root
        {
            return Err("ENGINE_FOLDER_CHANGED".to_string());
        }
        let mut next = current.clone();
        apply_status(&mut next.translation.local_engine, status)?;
        if setup {
            next.translation.enable_local_engine = true;
            next.translation.allow_mock_fallback = false;
        }
        persist(&next).map_err(|_| "ENGINE_FOLDER_SAVE".to_string())?;
        *current = next;
        *lock_or_recover(&state.setup_model_source) = None;
        state.recovery.complete();
        Ok(())
    })
}

#[cfg(test)]
#[path = "engine_folder_tests.rs"]
mod tests;
