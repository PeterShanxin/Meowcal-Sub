//! Home reads a snapshot. The worker alone checks disks, verifies files and switches Core.
use super::{
    folder,
    search::{self, Found, Places},
    EngineManifest, LocalEngineConfig,
};
use crate::{app_state::AppState, config_save, core_client, sync_utils::lock_or_recover};
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::{oneshot, Mutex as AsyncMutex};

#[derive(serde::Serialize)]
pub struct Status {
    #[serde(flatten)]
    status: crate::commands::LocalEngineStatus,
    #[serde(flatten)]
    recovery: Option<View>,
}

pub(crate) async fn status(app: &AppHandle, state: &AppState) -> Result<Status, String> {
    use crate::{engine_status, llm::LocalEnginePhase};
    let config = state.loaded_config().await?.translation.local_engine;
    let recovery = state.recovery.poll(app);
    let snapshot = if let Some(view) = &recovery {
        let mut snapshot = engine_status::busy_snapshot(&config, None);
        if !view.searching {
            snapshot.phase = LocalEnginePhase::FolderMissing;
        }
        snapshot
    } else {
        let snapshot = engine_status::get_status_tauri(config).await?;
        if matches!(snapshot.phase, LocalEnginePhase::FolderMissing) {
            state.recovery.begin(app);
        }
        snapshot
    };
    Ok(Status {
        status: crate::commands::local_engine_status_from_snapshot(snapshot),
        recovery,
    })
}

#[derive(Clone, Default, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct View {
    searching: bool,
    missing_drive: Option<char>,
    repair_bytes: Option<u64>,
    repair_downloads: Option<Value>,
    #[serde(skip)]
    drives: Option<u32>,
    #[serde(skip)]
    sources: Found,
}

#[derive(Default)]
pub(crate) struct Recovery {
    pub(super) worker: Arc<AsyncMutex<()>>,
    view: Mutex<Option<View>>,
    cancel: Mutex<Option<oneshot::Sender<()>>>,
    pub(super) chosen_archive: Mutex<Option<PathBuf>>,
}

impl Recovery {
    pub(crate) fn begin(&self, app: &AppHandle) {
        *lock_or_recover(&self.view) = Some(View {
            searching: true,
            ..View::default()
        });
        self.poll(app);
    }

    pub(crate) fn finish_choice(&self, success: bool) {
        if success {
            *lock_or_recover(&self.view) = None;
            *lock_or_recover(&self.chosen_archive) = None;
        } else if let Some(view) = lock_or_recover(&self.view).as_mut() {
            view.drives = None;
        }
    }

    fn poll(&self, app: &AppHandle) -> Option<View> {
        let view = lock_or_recover(&self.view).clone()?;
        if let Ok(guard) = self.worker.clone().try_lock_owned() {
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let _worker = guard;
                let state = app.state::<AppState>();
                if let Err(error) = check(&app, &state).await {
                    tracing::warn!(%error, "Checking engine storage");
                    if error.starts_with("CORE_") {
                        state.recovery.finish_choice(true);
                    }
                }
            });
        }
        Some(view)
    }
}

fn locations(app: &AppHandle, old: PathBuf, mask: u32) -> Result<Places, String> {
    let profile = core_client::profile(app);
    let channel = crate::app_profile::store_core_storage_base()?;
    let root = meowcal_core::storage::resolve_root("sub1", profile, channel.as_deref())?;
    let default = crate::engine_config::core_storage_base(&root)
        .ok_or("CORE_STORAGE_PATH")?
        .to_owned();
    let volume = old
        .ancestors()
        .last()
        .ok_or("CORE_STORAGE_PATH")?
        .to_owned();
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    Ok(Places {
        old,
        volume,
        fixed: search::fixed_drives(mask),
        default,
        cache,
        profile,
    })
}

async fn discover(
    app: &AppHandle,
    saved: &LocalEngineConfig,
    manifest: &EngineManifest,
    mask: u32,
    initial: bool,
) -> Result<Found, String> {
    let old = saved.managed_cache_root().ok_or("ENGINE_FOLDER_CHANGED")?;
    let app = app.clone();
    let saved = saved.clone();
    let (places, old) = tokio::task::spawn_blocking(move || {
        if initial && search::local(&old) && !super::folder_missing(&saved) {
            return Ok::<_, String>((None, old));
        }
        Ok((Some(locations(&app, old.clone(), mask)?), old))
    })
    .await
    .map_err(|e| e.to_string())??;
    let Some(places) = places else {
        // A reachable registration still uses the ordinary status path, without rehashing the model.
        return Ok(Found {
            base: Some(old),
            ..Found::default()
        });
    };
    places.scan(manifest).await
}

async fn probe(
    app: &AppHandle,
    state: &AppState,
    saved: &LocalEngineConfig,
    mask: u32,
    initial: bool,
) -> Result<Found, String> {
    let manifest = EngineManifest::shipped().map_err(|e| e.to_string())?;
    let scan = async {
        let mut found = discover(app, saved, &manifest, mask, initial).await?;
        include_choice(&mut found, state, &manifest).await;
        Ok(found)
    };
    tokio::time::timeout(search::LIMIT, scan)
        .await
        .unwrap_or_else(|_| {
            let drive = saved.managed_cache_root().and_then(|p| search::letter(&p));
            Ok(Found {
                missing_drive: drive.filter(|c| mask & (1 << (*c as u8 - b'A')) == 0),
                ..Found::default()
            })
        })
}

pub(super) async fn include_choice(found: &mut Found, state: &AppState, manifest: &EngineManifest) {
    if found.base.is_none() {
        if let Some(model) = folder::setup_model(state, manifest).await {
            found.model = Some(model);
        }
        if let Some(root) = folder::chosen_archive(state, manifest).await {
            found.archive = Some(root);
        }
    }
}

async fn check(app: &AppHandle, state: &AppState) -> Result<(), String> {
    let recovery = &state.recovery;
    let mask = search::connected();
    let saved = state.loaded_config().await?.translation.local_engine;
    let Some(view) = lock_or_recover(&recovery.view).clone() else {
        return Ok(());
    };
    if view.drives == Some(mask) {
        let copy = saved.clone();
        let back = tokio::task::spawn_blocking(move || {
            !view.sources.still_present()
                || copy
                    .managed_cache_root()
                    .is_some_and(|root| search::local(&root) && !super::folder_missing(&copy))
        });
        if !matches!(
            tokio::time::timeout(search::LIMIT, back).await,
            Ok(Ok(true))
        ) {
            return Ok(());
        }
    }
    let mut found = probe(app, state, &saved, mask, view.searching).await?;
    if let Some(base) = found.base.take() {
        let _maintenance = state
            .session_lifecycle
            .try_lock_for_maintenance(|| state.is_translation_running())?;
        let _save = state.settings_save.lock().await;
        let current = state.loaded_config().await?.translation.local_engine;
        if current.managed_runtime != saved.managed_runtime {
            recovery.finish_choice(true);
            return Ok(());
        }
        let result = if found.model.is_none() {
            let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
            tokio::task::block_in_place(|| {
                core_client::select_storage_root(Some(base.clone()), vec![base, cache])?;
                if let Some(status) = super::installed_status() {
                    super::persist_core_status(app, &mut lock_or_recover(&state.config), status)?;
                }
                Ok::<(), String>(())
            })
        } else {
            let app = app.clone();
            folder::adopt(state, current, (Some(base), found.roots().1), move |cfg| {
                config_save::save_config(&app, cfg)
            })
            .await
        };
        if result.is_ok() {
            recovery.finish_choice(true);
            return Ok(());
        }
        tracing::warn!(?result, "Could not open the recovered engine");
    }
    let mut view = review(&found).await?;
    view.drives = Some(mask);
    *lock_or_recover(&recovery.view) = Some(view);
    Ok(())
}

async fn review(found: &Found) -> Result<View, String> {
    let mut downloads = core_client::setup_downloads()
        .await?
        .ok_or("CORE_INSTALL_PATHS_MISSING")?;
    if found.model.is_some() {
        downloads["modelBytes"] = 0.into();
    }
    if found.archive.is_some() {
        downloads["runtimeBytes"] = 0.into();
    }
    let bytes = ["modelBytes", "runtimeBytes", "accelerationBytes"]
        .iter()
        .filter_map(|key| downloads[*key].as_u64())
        .sum();
    Ok(View {
        searching: false,
        missing_drive: found.missing_drive,
        repair_bytes: Some(bytes),
        repair_downloads: Some(downloads),
        sources: found.clone(),
        drives: None,
    })
}

#[tauri::command]
pub fn cancel_engine_repair(state: State<'_, AppState>) {
    if let Some(cancel) = lock_or_recover(&state.recovery.cancel).take() {
        let _ = cancel.send(());
    }
}

#[tauri::command]
pub async fn repair_engine_folder(
    app: AppHandle,
    state: State<'_, AppState>,
    expected_bytes: u64,
) -> Result<(), String> {
    let recovery = &state.recovery;
    let (send, mut cancel) = oneshot::channel();
    {
        let mut slot = lock_or_recover(&recovery.cancel);
        if slot.is_some() {
            return Err("CORE_INSTALL_BUSY".into());
        }
        *slot = Some(send);
    }
    let _clear = scopeguard::guard((), |_| {
        lock_or_recover(&recovery.cancel).take();
    });
    let _worker = tokio::select! {
        _ = &mut cancel => return Err("ENGINE_REPAIR_CANCELLED".into()),
        lock = recovery.worker.lock() => lock,
    };
    if lock_or_recover(&recovery.view)
        .as_ref()
        .and_then(|v| v.repair_bytes)
        != Some(expected_bytes)
    {
        return Err("ENGINE_FOLDER_CHANGED".into());
    }
    let _maintenance = state
        .session_lifecycle
        .try_lock_for_maintenance(|| state.is_translation_running())?;
    let _save = state.settings_save.lock().await;
    let saved = state.loaded_config().await?.translation.local_engine;
    let mask = search::connected();
    let found = tokio::select! {
        _ = &mut cancel => return Err("ENGINE_REPAIR_CANCELLED".into()),
        result = probe(&app, &state, &saved, mask, false) => result?,
    };
    if found.base.is_some() {
        let result = folder::adopt(&state, saved, found.roots(), move |cfg| {
            config_save::save_config(&app, cfg)
        })
        .await;
        recovery.finish_choice(result.is_ok());
        return result;
    }
    let view = review(&found).await?;
    if view.repair_bytes != Some(expected_bytes) {
        *lock_or_recover(&recovery.view) = Some(view);
        return Err("ENGINE_FOLDER_CHANGED".into());
    }
    let progress_app = app.clone();
    let progress = Arc::new(move |line: String| {
        let _ = progress_app.emit_to("main", "engine-repair-progress", line);
    });
    let result = install(&state, saved, found, progress, cancel, |cfg| {
        config_save::save_config(&app, cfg)
    })
    .await;
    recovery.finish_choice(result.is_ok());
    result
}

async fn install(
    state: &AppState,
    saved: LocalEngineConfig,
    found: Found,
    progress: core_client::Progress,
    mut cancel: oneshot::Receiver<()>,
    persist: impl FnOnce(&crate::config::AppConfig) -> Result<(), String>,
) -> Result<(), String> {
    super::with_storage(found.roots(), async {
        let status = tokio::select! {
            biased;
            _ = &mut cancel => return Err("ENGINE_REPAIR_CANCELLED".into()),
            result = core_client::install(progress) => result?,
        };
        if !status.installed {
            return Err("ENGINE_INSTALL_INCOMPLETE".into());
        }
        folder::save_status(state, saved, status, persist)
    })
    .await
}
