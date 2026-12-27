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
use tokio::sync::{watch, Mutex as AsyncMutex};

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
    let mut recovery = state.recovery.poll(app);
    let snapshot = if let Some(view) = &recovery {
        let mut snapshot = engine_status::busy_snapshot(&config, None);
        if !matches!(view, View::Searching { .. }) {
            snapshot.phase = LocalEnginePhase::FolderMissing;
        }
        snapshot
    } else {
        let snapshot = engine_status::get_status_tauri(config.clone()).await?;
        if matches!(snapshot.phase, LocalEnginePhase::FolderMissing) {
            state.recovery.begin(app, &config);
            recovery = lock_or_recover(&state.recovery.view).clone();
        }
        snapshot
    };
    Ok(Status {
        status: crate::commands::local_engine_status_from_snapshot(snapshot),
        recovery,
    })
}

#[derive(Clone, serde::Serialize)]
#[serde(untagged, rename_all_fields = "camelCase")]
enum View {
    Searching {
        searching: bool,
        missing_drive: Option<char>,
    },
    Waiting(Quote),
    Failed {
        recovery_error: String,
    },
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Quote {
    missing_drive: Option<char>,
    repair_bytes: u64,
    repair_downloads: Value,
    #[serde(skip)]
    roots: super::StorageRoots,
    #[serde(skip)]
    drives: u32,
    #[serde(skip)]
    seen: Vec<search::FileState>,
}

#[derive(Default)]
pub(crate) struct Recovery {
    pub(crate) worker: Arc<AsyncMutex<()>>,
    view: Mutex<Option<View>>,
    pub(super) cancel: watch::Sender<()>,
    pub(super) chosen_archive: Mutex<Option<PathBuf>>,
}

impl Recovery {
    pub(crate) fn begin(&self, app: &AppHandle, saved: &LocalEngineConfig) {
        if !self.active() {
            self.searching(disconnected(saved, search::connected()));
            self.poll(app);
        }
    }
    pub(crate) fn active(&self) -> bool {
        lock_or_recover(&self.view).is_some()
    }
    pub(super) fn complete(&self) {
        *lock_or_recover(&self.view) = None;
        *lock_or_recover(&self.chosen_archive) = None;
    }
    pub(super) fn searching(&self, missing_drive: Option<char>) {
        *lock_or_recover(&self.view) = Some(View::Searching {
            searching: true,
            missing_drive,
        });
    }
    pub(super) fn fail(&self, error: &str) {
        tracing::warn!(%error, "Checking engine storage");
        *lock_or_recover(&self.view) = Some(View::Failed {
            recovery_error: error.into(),
        });
    }
    pub(super) fn stop(&self) {
        let _ = self.cancel.send(());
    }

    fn poll(&self, app: &AppHandle) -> Option<View> {
        let guard = self.worker.clone().try_lock_owned();
        let view = lock_or_recover(&self.view).clone()?;
        let Ok(guard) = guard else {
            return Some(view);
        };
        if matches!(view, View::Failed { .. }) {
            return Some(view);
        }
        let app = app.clone();
        let previous = view.clone();
        let mut cancel = self.cancel.subscribe();
        tauri::async_runtime::spawn(async move {
            let _worker = guard;
            if let View::Waiting(quote) = previous {
                let unchanged = tokio::task::spawn_blocking(move || {
                    quote.drives == search::connected()
                        && !quote.seen.iter().any(search::FileState::changed)
                })
                .await;
                if matches!(unchanged, Ok(true)) {
                    return;
                }
            }
            let _ = check(&app, &app.state::<AppState>(), &mut cancel).await;
        });
        Some(view)
    }
}

fn disconnected(saved: &LocalEngineConfig, mask: u32) -> Option<char> {
    search::letter(&saved.managed_cache_root()?).filter(|c| mask & (1 << (*c as u8 - b'A')) == 0)
}

fn locations(app: &AppHandle, old: PathBuf, mask: u32) -> Result<Places, String> {
    let profile = core_client::profile(app);
    let channel = crate::app_profile::store_core_storage_base()?;
    let root = meowcal_core::storage::resolve_root("sub1", profile, channel.as_deref())?;
    let default = crate::engine_config::core_storage_base(&root)
        .ok_or("CORE_STORAGE_PATH")?
        .to_owned();
    let volume = old.ancestors().last().unwrap_or(&old).to_owned();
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

pub(super) async fn include_choice(found: &mut Found, state: &AppState, manifest: &EngineManifest) {
    if let Some(model) = folder::setup_model(state, manifest).await {
        found.model = Some(model);
    }
    if let Some(root) = folder::chosen_archive(state, manifest).await {
        found.archive = Some(root);
    }
}

pub(super) async fn reserve(
    state: &AppState,
) -> Result<tokio::sync::MutexGuard<'_, ()>, &'static str> {
    state
        .session_lifecycle
        .reserve_recovery(|| state.is_translation_running())
        .await
}

// The caller owns the worker until the result is published or the install ends.
async fn check(
    app: &AppHandle,
    state: &AppState,
    cancel: &mut watch::Receiver<()>,
) -> Result<Option<Quote>, String> {
    let result = discover(app, state, cancel).await;
    match &result {
        Ok(Some(quote)) => {
            *lock_or_recover(&state.recovery.view) = Some(View::Waiting(quote.clone()))
        }
        Err(error) if error != "ENGINE_REPAIR_CANCELLED" => state.recovery.fail(error),
        _ => {}
    }
    result
}

async fn discover(
    app: &AppHandle,
    state: &AppState,
    cancel: &mut watch::Receiver<()>,
) -> Result<Option<Quote>, String> {
    let saved = state.loaded_config().await?.translation.local_engine;
    let mask = search::connected();
    state.recovery.searching(disconnected(&saved, mask));
    let old = saved.managed_cache_root().ok_or("ENGINE_FOLDER_CHANGED")?;
    let handle = app.clone();
    let stop = cancel.clone();
    let (mut found, manifest) = tokio::task::spawn_blocking(move || {
        let manifest = EngineManifest::shipped().map_err(|e| e.to_string())?;
        let found = locations(&handle, old, mask)?
            .find(&manifest, || stop.has_changed().unwrap_or(true))?;
        Ok::<_, String>((found, manifest))
    })
    .await
    .map_err(|e| e.to_string())??;
    if !found.complete.is_empty() {
        let _maintenance = reserve(state).await?;
        for roots in found.complete.drain(..) {
            let app = app.clone();
            match folder::adopt(state, saved.clone(), roots, cancel, move |cfg| {
                config_save::save_config(&app, cfg)
            })
            .await
            {
                Ok(()) => return Ok(None),
                Err(error)
                    if matches!(
                        error.as_str(),
                        "ENGINE_FOLDER_SAVE" | "ENGINE_FOLDER_CHANGED" | "ENGINE_REPAIR_CANCELLED"
                    ) =>
                {
                    return Err(error)
                }
                Err(error) => tracing::warn!(%error, "Could not open a recovered engine"),
            }
        }
    }
    price(&mut found, state, &manifest, cancel, mask)
        .await
        .map(Some)
}

async fn price(
    found: &mut Found,
    state: &AppState,
    manifest: &EngineManifest,
    cancel: &mut watch::Receiver<()>,
    mask: u32,
) -> Result<Quote, String> {
    tokio::select! {
        biased;
        _ = cancel.changed() => Err("ENGINE_REPAIR_CANCELLED".into()),
        result = async {
            include_choice(found, state, manifest).await;
            review(found, mask).await
        } => result,
    }
}

async fn review(found: &Found, mask: u32) -> Result<Quote, String> {
    let mut downloads = core_client::setup_downloads_at(found.destination.clone())
        .await?
        .ok_or("CORE_INSTALL_PATHS_MISSING")?;
    if found.model.is_some() {
        downloads["modelBytes"] = 0.into();
    }
    if found.archive.is_some() {
        downloads["runtimeBytes"] = 0.into();
    }
    if downloads["modelBytes"] == 0
        && (downloads["runtimeBytes"] == 0 || downloads["runtimeBundled"] == true)
    {
        downloads["accelerationBytes"] = Value::Null;
    }
    let bytes = ["modelBytes", "runtimeBytes", "accelerationBytes"]
        .iter()
        .filter_map(|key| downloads[*key].as_u64())
        .sum();
    Ok(Quote {
        missing_drive: found.missing_drive,
        repair_bytes: bytes,
        repair_downloads: downloads,
        roots: found.roots(),
        drives: mask,
        seen: found.seen.clone(),
    })
}

#[path = "engine_repair.rs"]
pub mod repair;

#[cfg(test)]
#[path = "engine_home_tests.rs"]
mod tests;
