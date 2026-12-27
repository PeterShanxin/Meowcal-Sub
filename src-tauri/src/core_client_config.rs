use serde::Deserialize;
use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{Manager, Runtime};

pub fn register<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<(), String> {
    publish(launch_for(app)?)
}

/// Registers with the storage already chosen, so that a request made at any
/// time after this finds it.
pub fn register_configured<R: Runtime>(
    app: &tauri::AppHandle<R>,
    storage_root: Option<PathBuf>,
    legacy_roots: Vec<PathBuf>,
    force_cpu: bool,
) -> Result<(), String> {
    validate_paths(storage_root.as_ref(), &legacy_roots)?;
    let mut launch = launch_for(app)?;
    launch.storage_root = launch.resolve_storage_root(storage_root);
    launch.legacy_roots = dedupe_paths(legacy_roots);
    launch.force_cpu = force_cpu;
    publish(launch)
}

pub fn is_registered() -> bool {
    super::CONFIG
        .get()
        .and_then(|config| config.lock().ok())
        .is_some_and(|config| config.is_some())
}

/// The Core that this app starts, whether or not it can run.
pub fn program_path<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    resolve_executable(profile(app), &resource_dir(app)?)
}

pub(crate) fn profile<R: Runtime>(app: &tauri::AppHandle<R>) -> &'static str {
    if app.config().identifier.ends_with(".dev") {
        "development"
    } else {
        "production"
    }
}

fn resource_dir<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    app.path()
        .resource_dir()
        .map_err(|error| format!("CORE_RESOURCE_DIR: {error}"))
}

fn launch_for<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<super::LaunchConfig, String> {
    let profile = profile(app);
    let resource_dir = resource_dir(app)?;
    let store_root = crate::app_profile::store_core_storage_base()?;
    let bundled_core = resource_dir.join("resources/core");
    let use_app_local_crt = cfg!(windows)
        && !cfg!(feature = "store")
        && bundled_core.join("vcruntime140.dll").is_file();
    let child_path = if use_app_local_crt {
        // The installed or portable Core loads its adjacent CRT; downloaded
        // runtime subprocesses inherit PATH to use those same packaged DLLs.
        let inherited = std::env::var_os("PATH").unwrap_or_default();
        let paths = std::iter::once(bundled_core).chain(std::env::split_paths(&inherited));
        Some(
            std::env::join_paths(paths)
                .map_err(|error| format!("CORE_APP_LOCAL_RUNTIME_PATH: {error}"))?,
        )
    } else {
        crate::app_profile::store_child_path()?
    };
    launch(
        resolve_executable(profile, &resource_dir)?,
        profile,
        store_root,
        child_path,
    )
}

pub fn register_headless(
    storage_root: Option<PathBuf>,
    legacy_roots: Vec<PathBuf>,
) -> Result<(), String> {
    publish(launch(
        resolve_executable("development", Path::new(env!("CARGO_MANIFEST_DIR")))?,
        "development",
        None,
        None,
    )?)?;
    configure_storage(storage_root, legacy_roots)
}

/// Whether `executable` is the Core that this app was built with.
pub fn verify_program(executable: &Path) -> Result<(), String> {
    if !executable.is_file() {
        return Err(format!("CORE_EXECUTABLE_MISSING: {}", executable.display()));
    }
    if super::CORE_SOURCE_CANDIDATE {
        return Ok(());
    }
    validate_reviewed_resource(
        executable,
        env!("MEOWCAL_EXPECTED_CORE_EXECUTABLE_SHA256"),
        env!("MEOWCAL_EXPECTED_CORE_LICENSE_SHA256"),
    )
}

fn publish(launch: super::LaunchConfig) -> Result<(), String> {
    let mut config = super::CONFIG
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "CORE_CONFIG_LOCK_POISONED".to_string())?;
    *config = Some(launch);
    Ok(())
}

fn launch(
    executable: PathBuf,
    profile: &'static str,
    default_storage_root: Option<PathBuf>,
    child_path: Option<std::ffi::OsString>,
) -> Result<super::LaunchConfig, String> {
    verify_program(&executable)?;
    crate::core_program::discard_leftovers(&executable);
    Ok(super::LaunchConfig {
        executable,
        profile,
        storage_root: default_storage_root.clone(),
        default_storage_root,
        child_path,
        legacy_roots: Vec::new(),
        force_cpu: false,
    })
}

pub fn configure_storage(
    storage_root: Option<PathBuf>,
    legacy_roots: Vec<PathBuf>,
) -> Result<(), String> {
    validate_paths(storage_root.as_ref(), &legacy_roots)?;
    if process_started() {
        return Err("CORE_ALREADY_STARTED: storage cannot change after hello".to_string());
    }
    let mut guard = super::CONFIG
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "CORE_CONFIG_LOCK_POISONED".to_string())?;
    let config = guard
        .as_mut()
        .ok_or_else(|| "CORE_NOT_REGISTERED".to_string())?;
    config.storage_root = config.resolve_storage_root(storage_root);
    config.legacy_roots = dedupe_paths(legacy_roots);
    Ok(())
}

fn process_started() -> bool {
    [&super::TRANSLATION, &super::OCR, &super::PACK_INSTALL]
        .iter()
        .any(|slot| {
            slot.get()
                .and_then(|slot| slot.lock().ok())
                .is_some_and(|slot| slot.is_some())
        })
}

pub fn select_storage_root(
    storage_root: Option<PathBuf>,
    legacy_roots: Vec<PathBuf>,
) -> Result<(Option<PathBuf>, Vec<PathBuf>), String> {
    validate_paths(storage_root.as_ref(), &legacy_roots)?;
    let mut guard = super::CONFIG
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "CORE_CONFIG_LOCK_POISONED".to_string())?;
    let config = guard
        .as_mut()
        .ok_or_else(|| "CORE_NOT_REGISTERED".to_string())?;
    let previous = (config.storage_root.clone(), config.legacy_roots.clone());
    let selected = config.resolve_storage_root(storage_root);
    if config.storage_root != selected || config.legacy_roots != legacy_roots {
        config.storage_root = selected;
        config.legacy_roots = legacy_roots;
        drop(guard);
        super::restart_owned();
    }
    Ok(previous)
}

/// Core latches CPU for the life of its process, so a changed choice stops the
/// running Core and the next request starts one with the new `hello`.
///
/// Without a registered Core none runs this session, and the saved setting
/// applies at the next launch; failing here would report a saved setting as lost.
pub fn select_cpu_only(cpu_only: bool) -> Result<(), String> {
    {
        let mut guard = super::CONFIG
            .get_or_init(|| Mutex::new(None))
            .lock()
            .map_err(|_| "CORE_CONFIG_LOCK_POISONED".to_string())?;
        let Some(config) = guard.as_mut() else {
            return Ok(());
        };
        if config.force_cpu == cpu_only {
            return Ok(());
        }
        config.force_cpu = cpu_only;
    }
    super::restart_engines();
    Ok(())
}

pub(super) fn validate_paths(storage: Option<&PathBuf>, legacy: &[PathBuf]) -> Result<(), String> {
    if storage.is_some_and(|path| !path.is_absolute())
        || legacy.iter().any(|path| !path.is_absolute())
    {
        return Err("CORE_STORAGE_PATH: every storage path must be absolute".to_string());
    }
    Ok(())
}

pub(super) fn dedupe_paths(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    paths.into_iter().fold(Vec::new(), |mut unique, path| {
        if !unique.contains(&path) {
            unique.push(path);
        }
        unique
    })
}

pub(super) fn resolve_executable(profile: &str, resource_dir: &Path) -> Result<PathBuf, String> {
    if let Some(path) = std::env::var_os("MEOWCAL_CORE_EXECUTABLE") {
        if profile != "development" && !cfg!(test) {
            return Err(
                "CORE_OVERRIDE_FORBIDDEN: MEOWCAL_CORE_EXECUTABLE is development-only".to_string(),
            );
        }
        return Ok(PathBuf::from(path));
    }
    if profile == "production" || !super::CORE_SOURCE_CANDIDATE {
        return Ok(resource_dir.join("resources/core/meowcal-core.exe"));
    }
    let target = if cfg!(target_arch = "aarch64") {
        "aarch64-pc-windows-msvc"
    } else {
        "x86_64-pc-windows-msvc"
    };
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .ok_or_else(|| "CORE_DEV_PATH: repository root unavailable".to_string())?;
    Ok(root
        .join("core/target")
        .join(target)
        .join("release/meowcal-core.exe"))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ReviewedCoreMetadata {
    schema_version: u32,
    core_version: String,
    api_version: u32,
    os: String,
    architecture: String,
    executable: String,
    executable_sha256: String,
    license: String,
    license_sha256: String,
}

pub fn validate_reviewed_resource(
    executable: &Path,
    expected_executable_hash: &str,
    expected_license_hash: &str,
) -> Result<(), String> {
    let resource_directory = executable.parent().ok_or_else(|| {
        "CORE_RELEASE_METADATA_MISSING: executable has no parent directory".to_string()
    })?;
    let metadata_path = resource_directory.join("meowcal-core.json");
    let metadata = std::fs::read_to_string(&metadata_path)
        .map_err(|error| format!("CORE_RELEASE_METADATA_MISSING: {error}"))?;
    let metadata: ReviewedCoreMetadata = serde_json::from_str(&metadata)
        .map_err(|error| format!("CORE_RELEASE_METADATA_INVALID: {error}"))?;
    let architecture = if cfg!(target_arch = "aarch64") {
        "arm64"
    } else {
        "x64"
    };
    if metadata.schema_version != 1
        || metadata.core_version != super::CORE_VERSION
        || metadata.api_version != super::API_VERSION
        || metadata.os != "windows"
        || metadata.architecture != architecture
        || metadata.executable != "meowcal-core.exe"
        || metadata.license != "LICENSE"
        || !is_sha256(&metadata.executable_sha256)
        || !is_sha256(&metadata.license_sha256)
        || metadata.executable_sha256 != expected_executable_hash
        || metadata.license_sha256 != expected_license_hash
    {
        return Err(
            "CORE_RELEASE_METADATA_INVALID: reviewed Core resource does not match the compiled pin"
                .to_string(),
        );
    }
    if sha256_file(executable)? != metadata.executable_sha256
        || sha256_file(&resource_directory.join(&metadata.license))? != metadata.license_sha256
    {
        return Err(
            "CORE_RELEASE_RESOURCE_MISMATCH: reviewed Core resource digest does not match metadata"
                .to_string(),
        );
    }
    Ok(())
}

pub(super) fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path)
        .map_err(|error| format!("CORE_RELEASE_RESOURCE_MISSING: {}: {error}", path.display()))?;
    let digest = meowcal_core::sha256::digest_reader(&mut file)
        .map_err(|error| format!("CORE_RELEASE_RESOURCE_READ: {}: {error}", path.display()))?;
    Ok(meowcal_core::sha256::encode_hex(&digest))
}

fn is_sha256(value: &str) -> bool {
    value.len() == 64
        && value != "0".repeat(64)
        && value.bytes().all(|byte| {
            byte.is_ascii_digit() || (byte.is_ascii_lowercase() && byte.is_ascii_hexdigit())
        })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn temporary_sources_are_removed_on_success_and_rolled_back_on_failure() {
        use super::super::{tests::hold_readiness, LaunchConfig, CONFIG};
        use std::sync::Arc;
        let _guard = hold_readiness();
        let old = std::env::temp_dir().join(format!("unplugged-{}", uuid::Uuid::new_v4()));
        let sources = vec![old.clone()];
        let slot = CONFIG.get_or_init(|| Mutex::new(None));
        let previous = slot.lock().unwrap().replace(LaunchConfig {
            executable: old.join("missing.exe"),
            profile: "development",
            storage_root: Some(old.clone()),
            default_storage_root: None,
            child_path: None,
            legacy_roots: sources.clone(),
            force_cpu: true,
        });
        let _restore = scopeguard::guard(previous, |config| *slot.lock().unwrap() = config);
        let result = tokio_test::block_on(crate::hy_mt_installer::install_at(
            (None, vec![old.join("cache")]),
            Arc::new(|_| {}),
            async |_| panic!("unexpected save"),
        ));
        assert!(result.is_err());
        let current = slot.lock().unwrap().clone().unwrap();
        assert_eq!(current.storage_root, Some(old));
        assert_eq!(current.legacy_roots, sources);
        let base = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let _clean = scopeguard::guard(&base, |path| {
            let _ = std::fs::remove_dir_all(path);
        });
        let source = base.join("sub2/development/0.3.9/x86_64");
        std::fs::create_dir_all(&source).unwrap();
        let roots = (Some(base.join("target")), vec![source]);
        tokio_test::block_on(crate::engine_recovery::with_storage(roots, async {
            Ok(())
        }))
        .unwrap();
        let current = slot.lock().unwrap().clone().unwrap();
        assert!(current.legacy_roots.is_empty());
    }

    #[test]
    fn clearing_custom_storage_restores_the_channel_default() {
        let mut config = super::super::LaunchConfig {
            executable: PathBuf::from("core.exe"),
            profile: "production",
            storage_root: None,
            default_storage_root: None,
            child_path: None,
            legacy_roots: Vec::new(),
            force_cpu: false,
        };
        assert_eq!(config.resolve_storage_root(None), None);
        let store_default = PathBuf::from(r"C:\cache\com.meowcal.sub.store\Core");
        config.default_storage_root = Some(store_default.clone());
        let custom = PathBuf::from(r"D:\MyModels");
        assert_eq!(
            config.resolve_storage_root(Some(custom.clone())),
            Some(custom)
        );
        assert_eq!(config.resolve_storage_root(None), Some(store_default));
    }
}
