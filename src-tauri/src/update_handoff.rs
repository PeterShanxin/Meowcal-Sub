// =============================================================================
// UPDATE HANDOFF - what has to stop before an installer replaces our files
// =============================================================================
// Applying an update runs the NSIS installer over the directory this app is
// executing from, and the updater plugin exits the process to let it. That exit
// is not `RunEvent::Exit`: none of the cleanup wired into the normal quit path
// runs, so the work has to happen before the handoff instead of after it.
//
// Stop the translation engine before it competes with the installer, and save
// window geometry because the normal exit hook will not run. Where the main
// window was is recorded later, by `install_update`, once the download is done.
//
// Deliberately not a no-op when translation is stopped: the overlay window and
// the engine can both be alive without a session running.
// =============================================================================

use crate::app_state::AppState;
use crate::commands::stop_translation;
use tauri::{AppHandle, State};
use tracing::info;

/// What the updater plugin runs right before it starts the installer. The
/// process ends as soon as the installer starts.
///
/// The plugin's default hides every window, drops the tray icon and gives up the
/// single-instance lock. When Windows then refuses to start the installer, the app
/// still runs with nothing left to say so. Only the tray icon must go this early,
/// because Windows keeps showing the icon of a process that ended, and
/// `installer_refused` can bring it back.
pub fn before_exit(app: &AppHandle) -> impl Fn() + Send + Sync + 'static {
    let app = app.clone();
    move || crate::tray::set_visible(&app, false)
}

/// The installer did not start, so this app stays.
pub fn installer_refused(app: &AppHandle) {
    crate::tray::set_visible(app, true);
}

/// Bring the app to a state an installer can overwrite.
///
/// Called from the front end immediately before `downloadAndInstall`.
///
/// Stop waits for capture cleanup; a bounded teardown failure prevents handoff.
#[tauri::command]
pub async fn prepare_for_update(state: State<'_, AppState>, app: AppHandle) -> Result<(), String> {
    info!("Preparing for an in-place update…");

    if state.settled_running().await {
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
