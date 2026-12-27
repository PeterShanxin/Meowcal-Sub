use crate::hy_mt_runtime::HyMtInstallPaths;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// Thin Tauri adapter over the shared Core installer. Storage selection and
/// artifact verification belong to Core; this module only forwards progress.
pub async fn install<R: Runtime>(
    app: &AppHandle<R>,
    engine: crate::config::LocalEngineConfig,
    model_source: Option<std::path::PathBuf>,
    save: impl FnOnce(HyMtInstallPaths) -> Result<(), String>,
) -> Result<(), String> {
    let default = app
        .path()
        .app_cache_dir()
        .map_err(|error| format!("ENGINE_CACHE_PATH: {error}"))?;
    let roots = tokio::task::spawn_blocking(move || {
        let (base, mut sources) = crate::engine_recovery::install_roots(&engine, &default);
        if let Some(source) = model_source {
            sources.insert(0, source);
        }
        (base, sources)
    })
    .await
    .map_err(|error| error.to_string())?;
    let progress_app = app.clone();
    let progress = Arc::new(move |line: String| emit_progress(&progress_app, line));
    install_at(roots, progress, save).await
}

pub(crate) async fn install_at(
    roots: crate::engine_recovery::StorageRoots,
    progress: crate::core_client::Progress,
    save: impl FnOnce(HyMtInstallPaths) -> Result<(), String>,
) -> Result<(), String> {
    crate::engine_recovery::with_storage(roots, async {
        let status = crate::core_client::install(progress).await?;
        if !status.installed {
            return Err("ENGINE_INSTALL_INCOMPLETE".to_string());
        }
        let paths = status
            .install_paths
            .ok_or_else(|| "CORE_INSTALL_PATHS_MISSING".to_string())?;
        save(HyMtInstallPaths {
            root: paths.root,
            runtime_dir: paths.runtime_dir,
            runtime_archive: paths.runtime_archive,
            executable: paths.executable,
            model_dir: paths.model_dir,
            model: paths.model,
        })
    })
    .await
}

fn emit_progress<R: Runtime>(app: &AppHandle<R>, line: impl Into<String>) {
    let _ = app.emit_to(
        "foundry-wizard",
        "wizard-output",
        serde_json::json!({"stream": "stdout", "line": line.into()}),
    );
}
