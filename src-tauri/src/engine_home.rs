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
    pending: Mutex<Option<Pending>>,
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

    pub(crate) fn active(&self) -> bool {
        lock_or_recover(&self.view).is_some()
    }

    pub(super) fn complete(&self) {
        *lock_or_recover(&self.view) = None;
        *lock_or_recover(&self.pending) = None;
        *lock_or_recover(&self.chosen_archive) = None;
    }

    pub(super) fn retry(&self) {
        if let Some(view) = lock_or_recover(&self.view).as_mut() {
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
                let (_send, mut cancel) = oneshot::channel();
                if let Err(error) = check(&app, &state, &mut cancel, false).await {
                    tracing::warn!(%error, "Checking engine storage");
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

// The future retains the directory position and verified files across time slices.
// Never start another hash just because a blocking read took longer than one slice.
type Scan = std::pin::Pin<Box<dyn std::future::Future<Output = Result<Found, String>> + Send>>;
struct Pending {
    scan: Scan,
    partial: Arc<Mutex<Found>>,
    delay: std::time::Duration,
    resume: tokio::time::Instant,
}

impl Pending {
    fn new(app: AppHandle, old: PathBuf, mask: u32) -> Self {
        let drive = search::letter(&old);
        let partial = Arc::new(Mutex::new(Found {
            missing_drive: drive.filter(|c| mask & (1 << (*c as u8 - b'A')) == 0),
            ..Found::default()
        }));
        let snapshot = partial.clone();
        let scan = Box::pin(async move {
            let places = tokio::task::spawn_blocking(move || locations(&app, old, mask))
                .await
                .map_err(|e| e.to_string())??;
            let manifest = EngineManifest::shipped().map_err(|e| e.to_string())?;
            places
                .scan_with(&manifest, |found| {
                    *lock_or_recover(&snapshot) = found.clone()
                })
                .await
        });
        Self {
            scan,
            partial,
            delay: std::time::Duration::from_secs(5),
            resume: tokio::time::Instant::now(),
        }
    }

    async fn advance(&mut self) -> Result<Result<Found, String>, tokio::time::error::Elapsed> {
        let result = tokio::time::timeout(search::LIMIT, &mut self.scan).await;
        if result.is_err() {
            self.resume = tokio::time::Instant::now() + self.delay;
            self.delay = (self.delay * 2).min(std::time::Duration::from_secs(60));
        }
        result
    }
}

pub(super) async fn include_choice(found: &mut Found, state: &AppState, manifest: &EngineManifest) {
    if let Some(model) = folder::setup_model(state, manifest).await {
        found.model = Some(model);
    }
    if let Some(root) = folder::chosen_archive(state, manifest).await {
        found.archive = Some(root);
    }
}

fn tried_saved_folder(found: &Found, old: &std::path::Path) -> bool {
    found
        .complete
        .iter()
        .any(|(base, _)| base.as_deref() == Some(old))
}

async fn scan_slice(
    recovery: &Recovery,
    mut work: Pending,
    cancel: &mut oneshot::Receiver<()>,
) -> Result<Found, String> {
    let result = tokio::select! {
        biased;
        _ = cancel => Err("ENGINE_REPAIR_CANCELLED".into()),
        result = work.advance() => match result {
            Ok(done) => return done,
            Err(_) => Ok(lock_or_recover(&work.partial).clone()),
        },
    };
    // Cancelling a button press must not discard Home's unfinished search.
    if recovery.active() {
        *lock_or_recover(&recovery.pending) = Some(work);
    }
    result
}

async fn check(
    app: &AppHandle,
    state: &AppState,
    cancel: &mut oneshot::Receiver<()>,
    refresh: bool,
) -> Result<(), String> {
    let recovery = &state.recovery;
    let mask = search::connected();
    let saved = state.loaded_config().await?.translation.local_engine;
    let Some(view) = lock_or_recover(&recovery.view).clone() else {
        return Ok(());
    };
    let mut pending = lock_or_recover(&recovery.pending).take();
    let old = saved.managed_cache_root().ok_or("ENGINE_FOLDER_CHANGED")?;
    if view.drives != Some(mask) {
        pending = None;
    } else if let Some(work) = pending.as_ref() {
        if !refresh && work.resume > tokio::time::Instant::now() {
            *lock_or_recover(&recovery.pending) = pending;
            return Ok(());
        }
    } else if !refresh {
        let copy = saved.clone();
        let root = old.clone();
        let sources = view.sources.clone();
        let changed = tokio::task::spawn_blocking(move || {
            !sources.still_present()
                || (!super::folder_missing(&copy) && !tried_saved_folder(&sources, &root))
        })
        .await
        .map_err(|e| e.to_string())?;
        if !changed {
            return Ok(());
        }
    }
    let work = pending.unwrap_or_else(|| Pending::new(app.clone(), old, mask));
    let mut found = scan_slice(recovery, work, cancel).await?;
    if !found.complete.is_empty() {
        let _maintenance = state
            .session_lifecycle
            .try_lock_for_maintenance(|| state.is_translation_running())?;
        if !recovery.active() {
            return Ok(());
        }
        for roots in &found.complete {
            if view.drives == Some(mask) && view.sources.complete.contains(roots) {
                continue;
            }
            let app = app.clone();
            match folder::adopt(
                state,
                saved.clone(),
                roots.clone(),
                &mut *cancel,
                move |cfg| config_save::save_config(&app, cfg),
            )
            .await
            {
                Ok(()) => return Ok(()),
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
    let manifest = EngineManifest::shipped().map_err(|e| e.to_string())?;
    include_choice(&mut found, state, &manifest).await;
    let mut next = review(&found).await?;
    next.drives = Some(mask);
    if let Some(view) = lock_or_recover(&recovery.view).as_mut() {
        *view = next;
    }
    Ok(())
}

async fn review(found: &Found) -> Result<View, String> {
    if found.destination.is_none() {
        return Ok(View {
            missing_drive: found.missing_drive,
            ..View::default()
        });
    }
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
    Ok(View {
        searching: false,
        missing_drive: found.missing_drive,
        repair_bytes: Some(bytes),
        repair_downloads: Some(downloads),
        sources: found.clone(),
        drives: None,
    })
}

#[path = "engine_repair.rs"]
pub mod repair;

#[cfg(test)]
#[path = "engine_home_tests.rs"]
mod tests;
