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
    let _maintenance = state
        .session_lifecycle
        .try_lock_for_maintenance(|| state.is_translation_running())?;
    let _save = state.settings_save.lock().await;
    let config = state.loaded_config().await?;
    locate(
        &state,
        config.translation.local_engine,
        folder,
        core_client::profile(&app),
        move |next| config_save::save_config(&app, next),
    )
    .await
}

struct Candidate {
    base: PathBuf,
    paths: HyMtInstallPaths,
}

fn candidate(
    saved: &LocalEngineConfig,
    chosen: &Path,
    profile: &str,
    manifest: &EngineManifest,
) -> Result<Candidate, String> {
    storage::validate_absolute(chosen).map_err(|_| "ENGINE_FOLDER_UNKNOWN")?;
    if !chosen.try_exists().map_err(|_| "ENGINE_FOLDER_ACCESS")? {
        return Err("ENGINE_FOLDER_UNKNOWN".into());
    }
    let old = saved.managed_cache_root().ok_or("ENGINE_FOLDER_UNKNOWN")?;
    let current = storage::resolve_root("sub1", profile, Some(&old))?;
    let runtime = manifest
        .runtime_for_current_arch()
        .map_err(|e| e.to_string())?;
    let mut layouts = vec![current
        .strip_prefix(&old)
        .map_err(|_| "ENGINE_FOLDER_UNKNOWN")?
        .to_owned()];
    if let Some(record) = &saved.managed_runtime {
        if let Some(root) = Path::new(&record.model_path).ancestors().find(|root| {
            crate::engine_config::core_storage_base(root) == Some(&old)
                && root.ends_with(std::env::consts::ARCH)
                && root
                    .parent()
                    .and_then(Path::parent)
                    .is_some_and(|p| p.ends_with(profile))
        }) {
            let suffix = root
                .strip_prefix(&old)
                .map_err(|_| "ENGINE_FOLDER_UNKNOWN")?;
            if suffix != layouts[0] && (suffix.starts_with("sub1") || suffix.starts_with(profile)) {
                layouts.push(suffix.to_owned());
            }
        }
    }
    layouts.push(PathBuf::from("meowcal-sub"));
    let mut bases = vec![chosen.to_owned()];
    if let Some(name) = old.file_name() {
        bases.push(chosen.join(name));
    }
    // Accept a child only when its relative name matches the known layout.
    for suffix in &layouts {
        let paths = HyMtInstallPaths::from_cache_root(suffix, manifest, runtime);
        for base in chosen
            .ancestors()
            .skip(1)
            .take(paths.model_dir.components().count())
        {
            let relative = chosen
                .strip_prefix(base)
                .map_err(|_| "ENGINE_FOLDER_UNKNOWN")?;
            if paths.model_dir.starts_with(relative) || paths.runtime_dir.starts_with(relative) {
                bases.push(base.to_owned());
            }
        }
    }
    for base in bases {
        for suffix in &layouts {
            let root = base.join(suffix);
            if !root.try_exists().map_err(|_| "ENGINE_FOLDER_ACCESS")? {
                continue;
            }
            let paths = HyMtInstallPaths::from_cache_root(root, manifest, runtime);
            if paths.model_dir.is_dir()
                || paths.runtime_dir.is_dir()
                || paths.runtime_archive.is_file()
            {
                return Ok(Candidate { base, paths });
            }
        }
    }
    Err("ENGINE_FOLDER_UNKNOWN".into())
}

async fn verify(
    candidate: &Candidate,
    manifest: &EngineManifest,
    state: &AppState,
) -> Result<(), String> {
    let paths = &candidate.paths;
    let probe = paths.root.join(format!(".write-{}", uuid::Uuid::new_v4()));
    let file = tokio::fs::File::create_new(&probe)
        .await
        .map_err(|_| "ENGINE_FOLDER_ACCESS")?;
    drop(file);
    tokio::fs::remove_file(probe)
        .await
        .map_err(|_| "ENGINE_FOLDER_ACCESS")?;
    let _lease = storage::Lease::acquire(&paths.root, false, Duration::ZERO)
        .await
        .map_err(|_| "ENGINE_FOLDER_ACCESS")?;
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

async fn locate(
    state: &AppState,
    saved: LocalEngineConfig,
    chosen: PathBuf,
    profile: &'static str,
    persist: impl FnOnce(&AppConfig) -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    let manifest = EngineManifest::shipped().map_err(|e| e.to_string())?;
    let (candidate, manifest, mut saved) = tokio::task::spawn_blocking(move || {
        if !folder_missing(&saved) {
            return Err("ENGINE_FOLDER_CHANGED".to_string());
        }
        candidate(&saved, &chosen, profile, &manifest).map(|found| (found, manifest, saved))
    })
    .await
    .map_err(|e| e.to_string())??;
    verify(&candidate, &manifest, state).await?;

    let previous = tokio::task::spawn_blocking(move || {
        // Core finds and locks its own versioned partitions. Only the old
        // app layout needs an explicit import source.
        let legacy = candidate
            .paths
            .root
            .ends_with("meowcal-sub")
            .then_some(candidate.paths.root)
            .into_iter()
            .collect();
        core_client::select_storage_root(Some(candidate.base), legacy)
    })
    .await
    .map_err(|e| e.to_string())??;
    let result = async {
        let status = core_client::ready(core_client::READY_TIMEOUT, None).await?;
        if !status.ready {
            return Err("ENGINE_NOT_READY".to_string());
        }
        apply_status(&mut saved, status)?;
        tokio::task::block_in_place(|| {
            config_save::update_live(
                &state.config,
                |config| {
                    config.translation.local_engine = saved;
                },
                persist,
            )
        })
        .map_err(|_| "ENGINE_FOLDER_SAVE".to_string())?;
        *lock_or_recover(&state.setup_model_source) = None;
        Ok(())
    }
    .await;
    if result.is_err() {
        tokio::task::spawn_blocking(move || {
            core_client::select_storage_root(previous.0, previous.1)
        })
        .await
        .map_err(|e| e.to_string())??;
    }
    result
}

#[cfg(test)]
#[path = "engine_folder_tests.rs"]
mod tests;
