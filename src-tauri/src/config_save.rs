// =============================================================================
// CONFIG_SAVE.RS - writing config.json without overwriting something better
// =============================================================================
// Reading lives in `config_store`. Writing lives here because it has a question
// reading does not: whether this session's config is even entitled to replace
// what is on disk.
//
// The #69 review found two ways it was not. Both had the same cause - the
// `Recovery` verdict was logged and then dropped, so every save behaved
// identically whether the config had been read cleanly or reconstructed from a
// fallback:
//
// - Refreshing the backup after a save could copy factory defaults over the last
//   known-good copy. If `config.json` was corrupt *and* `config.bak.json` was
//   briefly locked, the app started on defaults while the backup still held the
//   only real settings - and the next window close destroyed it. That is #64
//   reproduced by the mechanism added to prevent it.
// - A config that was merely locked at startup is served from the backup, and
//   the moment the lock released, any save wrote that stale copy over the real
//   file - with no quarantine, because the locked path deliberately skips it.
//
// `Provenance` is the answer to both: a session that did not read its config
// cleanly may still save, but it may not refresh the backup, and it may never
// overwrite a file that has since become readable.
// =============================================================================

use crate::config::AppConfig;
use crate::config_store::{backup_path, read_from, sibling, LoadOutcome};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

/// Where this session's config came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Provenance {
    /// Read cleanly off disk. It may replace what is there, and the backup may
    /// be refreshed from it.
    Authoritative,
    /// Reconstructed from a backup or from defaults. Usable for the session, but
    /// not evidence of what the user's settings actually are.
    Fallback,
    /// Defaults, while a settings file that could not be read is still there.
    /// It may hold the real settings, so nothing is saved.
    Undecided,
}

/// Set once per launch by `config_store::load_and_report`, whether the app or
/// the browser dev server was the one that loaded.
///
/// A static rather than a field on `AppState` because every save site already
/// reaches `save_config` with nothing but an `AppHandle`, and threading a flag
/// through all of them would put the guard's correctness in the hands of each
/// caller. There is exactly one config per process, so there is exactly one
/// answer.
static SESSION_PROVENANCE: Mutex<Provenance> = Mutex::new(Provenance::Authoritative);

pub fn remember_provenance(provenance: Provenance) {
    *crate::sync_utils::lock_or_recover(&SESSION_PROVENANCE) = provenance;
}

pub fn session_provenance() -> Provenance {
    *crate::sync_utils::lock_or_recover(&SESSION_PROVENANCE)
}

/// The exact bytes this process last wrote to each config path.
///
/// A fallback session refuses to overwrite a config that became readable,
/// because that file may hold newer settings than the backup it is running on.
/// But a recovery writes its own copy back at startup, and the first save of a
/// defaulted session creates the file - so without this, the session refused
/// its own file and every later settings change failed until a restart. A file
/// that is byte for byte what this session wrote holds nothing newer.
static OWN_WRITES: OnceLock<Mutex<HashMap<PathBuf, Vec<u8>>>> = OnceLock::new();

fn own_writes() -> std::sync::MutexGuard<'static, HashMap<PathBuf, Vec<u8>>> {
    crate::sync_utils::lock_or_recover(OWN_WRITES.get_or_init(Default::default))
}

fn written_by_this_session(path: &Path) -> bool {
    let Ok(bytes) = fs::read(path) else {
        return false;
    };
    own_writes().get(path).is_some_and(|own| *own == bytes)
}

/// Write the config and remember it as this session's own, so the fallback
/// guard in `save_to` lets the session keep saving over it. Used by `save_to`
/// and by the startup write-back of a recovered config - never for a file some
/// other writer may have produced.
pub fn write_as_session(path: &Path, config: &AppConfig) -> Result<(), String> {
    let json = serialized(config)?;
    write_json(path, &json)?;
    own_writes().insert(path.to_path_buf(), json.into_bytes());
    Ok(())
}

/// Save config to disk atomically, refusing to make anything worse.
pub fn save_config(app: &tauri::AppHandle, config: &AppConfig) -> Result<(), String> {
    let path = crate::config_store::get_config_path(app)?;
    save_to(&path, config, session_provenance())
}

/// Serialize read-modify-write and publication under the live config lock.
/// Run on a blocking worker; callbacks must not lock `live` again.
pub fn update_live(
    live: &std::sync::Mutex<AppConfig>,
    update: impl FnOnce(&mut AppConfig),
    persist: impl FnOnce(&AppConfig) -> Result<(), String>,
) -> Result<AppConfig, String> {
    let mut current = crate::sync_utils::lock_or_recover(live);
    let mut next = current.clone();
    update(&mut next);
    persist(&next)?;
    *current = next.clone();
    Ok(next)
}

/// Publish a change for this run, then write it.
///
/// Settings and subtitle areas stay in effect when the file cannot be written:
/// a scanner's lock or a full disk may cost the next launch a setting, but it
/// must not cost this run its translation. The caller still reports the
/// failed write. The same locking rules as `update_live` apply.
pub fn apply_live(
    live: &std::sync::Mutex<AppConfig>,
    update: impl FnOnce(&mut AppConfig),
    persist: impl FnOnce(&AppConfig) -> Result<(), String>,
) -> (AppConfig, Result<(), String>) {
    let mut current = crate::sync_utils::lock_or_recover(live);
    update(&mut current);
    let written = persist(&current);
    (current.clone(), written)
}

/// Save, and say so when it fails.
///
/// The background save sites - the capture region, the window geometry - had no
/// caller able to act on an error and so discarded it. That is the user-visible
/// half of #64 through a different door: a region set once and silently gone at
/// the next launch. Nothing here can recover, but it must not be silent.
pub fn save_or_warn(app: &tauri::AppHandle, config: &AppConfig, what: &str) {
    if let Err(error) = save_config(app, config) {
        tracing::warn!("Could not save {what}: {error}");
    }
}

/// The whole save decision, on a path so it can be tested without a Tauri app.
pub fn save_to(path: &Path, config: &AppConfig, provenance: Provenance) -> Result<(), String> {
    if provenance == Provenance::Undecided {
        return Err(
            "the saved settings could not be read at startup, so the defaults of this \
             session were not written over them"
                .to_string(),
        );
    }
    let on_disk = read_from(path);

    // A file we could not read is not a file we may replace. Its bytes may be
    // intact behind a lock, and `write_atomic`'s rename would destroy them.
    if let LoadOutcome::Unreadable(reason) = &on_disk {
        return Err(format!(
            "config.json {reason}, so it was left alone rather than overwritten"
        ));
    }

    // A fallback session holds the backup's contents, not the user's. If the real
    // config is readable again, it is newer than what we are holding and must
    // win - otherwise the lock that lasted 200ms costs every setting changed
    // since the backup was last refreshed.
    if provenance == Provenance::Fallback
        && matches!(on_disk, LoadOutcome::Loaded(_))
        && !written_by_this_session(path)
    {
        return Err(
            "config.json became readable again, so this session's fallback copy was not \
             written over it"
                .to_string(),
        );
    }

    let mut config = config.clone();
    if let LoadOutcome::Loaded(ref disk) = on_disk {
        preserve_app_owned(disk, &mut config);
    }
    write_as_session(path, &config)?;

    // Keep the fallback current, but only from a session that read its config
    // cleanly. Refreshing only at startup meant a tray app left running for days
    // backed up once, so a corruption on Wednesday restored Monday. Refreshing
    // from a fallback session is worse still: it would copy defaults over the
    // one surviving record of the user's settings.
    if provenance == Provenance::Authoritative {
        refresh_backup(path);
    }
    Ok(())
}

/// Refuse to write away the settings the app owns and the UI never sends.
///
/// Some of the config is not the settings form's to give: the engine
/// registration, the capture region, the DPI scale it was measured at, and the
/// window geometry are all written by the app as it runs. A caller that saves a
/// settings payload has no value for them, and `AppConfig`'s `default` fills
/// each absent key with a blank - so writing that payload straight through
/// erases them.
///
/// `commands::save_settings` re-attaches all four from `AppState` before saving,
/// which is why the Tauri path never lost them. That is caller discipline, and
/// the browser dev server did not have it: its settings save wrote the POSTed
/// body as-is, blanking the capture region in the *installed app's* config file
/// (#68, #71). Doing it here instead means the guarantee follows the file rather
/// than the caller, and a third entry point cannot quietly reintroduce the bug.
///
/// Absence is the only trigger. A caller that *does* carry a value - the Tauri
/// path, which reads the live region and geometry - still overwrites what is on
/// disk, because moving the capture region has to be savable.
fn preserve_app_owned(on_disk: &AppConfig, config: &mut AppConfig) {
    if config.translation.local_engine.managed_runtime.is_none() {
        config
            .translation
            .local_engine
            .preserve_managed_runtime_from(&on_disk.translation.local_engine);
    }
    if config.last_capture_region.is_none() {
        config.last_capture_region = on_disk.last_capture_region;
    }
    if config.last_areas.is_none() {
        config.last_areas = on_disk.last_areas.clone();
    }
    if config.last_capture_scale_factor.is_none() {
        config.last_capture_scale_factor = on_disk.last_capture_scale_factor;
    }
    if config.last_capture_monitor.is_none()
        && config.last_capture_region == on_disk.last_capture_region
    {
        config.last_capture_monitor = on_disk.last_capture_monitor.clone();
    }
    // Geometry is a struct rather than an `Option`, so "not supplied" has to be
    // read off the fields. A window with no position and no size was never
    // measured; a maximised flag alone cannot restore a window.
    let supplied = &config.window_preferences;
    let unset = supplied.width.is_none()
        && supplied.height.is_none()
        && supplied.x.is_none()
        && supplied.y.is_none();
    if unset {
        config.window_preferences = on_disk.window_preferences.clone();
    }
}

/// Keep the last-known-good copy in step with a config that just parsed.
///
/// Staged and renamed rather than copied straight over. A plain `fs::copy` can
/// be interrupted halfway, leaving a truncated backup - and the backup would
/// then fail in exactly the interruption class it exists to survive, so the next
/// corrupt config would fall through to defaults with no fallback at all.
///
/// A failure is logged rather than propagated: the config itself was written, so
/// the save succeeded. But it must not pass silently, because it means the
/// recovery net is not there.
pub fn refresh_backup(path: &Path) {
    let backup = backup_path(path);
    let result = fs::File::open(path).and_then(|mut source| {
        replace_file(&backup, |file| std::io::copy(&mut source, file).map(|_| ()))
    });
    if let Err(error) = result {
        tracing::warn!("Could not refresh the config backup: {error}");
    }
}

/// Write the config so that it is either wholly the old one or wholly the new.
///
/// `fs::write` truncates before it writes, so an interruption leaves a file that
/// exists, parses as nothing, and reads as "no settings". Writing a temporary
/// beside the target and renaming over it is atomic on NTFS, so a reader always
/// sees one complete version or the other.
pub fn write_atomic(path: &Path, config: &AppConfig) -> Result<(), String> {
    write_json(path, &serialized(config)?)
}

fn serialized(config: &AppConfig) -> Result<String, String> {
    let mut config = config.clone();
    config.normalize();
    serde_json::to_string_pretty(&config).map_err(|error| error.to_string())
}

fn write_json(path: &Path, json: &str) -> Result<(), String> {
    use std::io::Write;
    replace_file(path, |file| file.write_all(json.as_bytes()))
        .map_err(|error| format!("Failed to replace config.json in the app data folder: {error}"))
}

// Resolve the file as well as the folder. A linked config and its backup
// can live on different volumes. Never replace a dangling link with defaults.
fn destination(path: &Path) -> std::io::Result<PathBuf> {
    match fs::symlink_metadata(path) {
        Ok(_) => path.canonicalize(),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let Some(name) = path.file_name() else {
                return Err(error);
            };
            let parent = path
                .parent()
                .filter(|p| !p.as_os_str().is_empty())
                .unwrap_or(Path::new("."));
            Ok(parent.canonicalize()?.join(name))
        }
        Err(error) => Err(error),
    }
}

fn replace_file(
    path: &Path,
    write: impl FnOnce(&mut fs::File) -> std::io::Result<()>,
) -> std::io::Result<()> {
    let target = destination(path)?;
    let temp = staging_path(&target);
    let mut file = fs::File::create_new(&temp)?;
    let result = write(&mut file).and_then(|()| file.sync_all());
    drop(file);
    result
        .and_then(|()| fs::rename(&temp, &target))
        .inspect_err(|_| {
            let _ = fs::remove_file(&temp);
        })
}

/// A staging name no concurrent save will also be using.
///
/// Saves are not serialised: autosave from the UI and the window-geometry
/// persistence both reach `save_config`, so two can overlap. Sharing one
/// `config.tmp.json` let the second writer overwrite the first's staged JSON
/// before its rename ran - so a save could report success having written the
/// other one's state - or steal the file outright and make the rename fail.
fn staging_path(path: &Path) -> PathBuf {
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let ticket = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    sibling(
        path,
        &format!("config.tmp.{}.{ticket}.json", std::process::id()),
    )
}

#[cfg(test)]
#[path = "config_save_tests.rs"]
mod tests;
