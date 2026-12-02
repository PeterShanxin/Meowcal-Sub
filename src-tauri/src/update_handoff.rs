// =============================================================================
// UPDATE HANDOFF - what has to stop before an installer replaces our files
// =============================================================================
// Applying an update runs the NSIS installer over the directory this app is
// executing from, and the updater plugin exits the process to let it. That exit
// is not `RunEvent::Exit`: none of the cleanup wired into the normal quit path
// runs, so the work has to happen before the handoff instead of after it.
//
// Stop the translation engine before it competes with the installer, and save
// window geometry because the normal exit hook will not run.
//
// Deliberately not a no-op when translation is stopped: the overlay window and
// the engine can both be alive without a session running.
// =============================================================================

use crate::app_state::AppState;
use crate::commands::stop_translation;
use crate::sync_utils::lock_or_recover;
use tauri::{AppHandle, State};
use tracing::info;

/// Bring the app to a state an installer can overwrite.
///
/// Called from the front end immediately before `downloadAndInstall`.
///
/// Stop waits for capture cleanup; a bounded teardown failure prevents handoff.
#[tauri::command]
pub async fn prepare_for_update(state: State<'_, AppState>, app: AppHandle) -> Result<(), String> {
    info!("Preparing for an in-place update…");

    // Scoped so the guard is dropped before the await: a `MutexGuard` held
    // across one makes this future non-Send and the command will not compile.
    let running = { *lock_or_recover(&state.is_running) };
    if running {
        stop_translation(state, app.clone()).await?;
    }

    crate::window_lifecycle::persist_main_geometry_from_app(&app);

    // `kill` then `wait` on a child that is slow to die would otherwise park a
    // tokio worker while the front end is awaiting this command.
    tauri::async_runtime::spawn_blocking(crate::hy_mt_runtime::shutdown_owned)
        .await
        .map_err(|error| format!("Could not stop the translation engine: {error}"))?;

    info!("Ready for the installer to replace this installation");
    Ok(())
}
