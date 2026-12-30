//! Seams for the first-setup fault drill (`tests/setup_drill`).
//!
//! The drill drives the real `meowcal-core` process against a local server, so
//! it needs small artifacts, short limits and a host other than Windows. Every
//! substitution sits behind the `setup-drill` feature. No package enables that
//! feature, so a released Core cannot be pointed at another manifest.
use std::time::Duration;

#[cfg(all(feature = "setup-drill", not(debug_assertions)))]
compile_error!("setup-drill replaces the shipped manifest and limits; never release it");

/// A network or start limit; a tenth of it in the drill.
pub(crate) const fn limit(shipped: Duration) -> Duration {
    if cfg!(feature = "setup-drill") {
        Duration::from_millis(shipped.as_millis() as u64 / 10)
    } else {
        shipped
    }
}

/// The drill's manifest, or `None` when the variable is absent. Its loopback
/// URLs would fail the shipped manifest's HTTPS rule, so it is not validated.
#[cfg(feature = "setup-drill")]
pub(crate) fn manifest() -> Option<crate::engine_manifest::EngineManifest> {
    let path = std::env::var_os("MEOWCAL_DRILL_MANIFEST")?;
    let bytes = std::fs::read(path).expect("drill manifest should be readable");
    Some(serde_json::from_slice(&bytes).expect("drill manifest should parse"))
}

/// The drill's file list for a runtime folder beside Core.
#[cfg(feature = "setup-drill")]
pub(crate) fn packaged_runtimes() -> Option<String> {
    let path = std::env::var_os("MEOWCAL_DRILL_PACKAGED_RUNTIMES")?;
    Some(std::fs::read_to_string(path).expect("drill file list should be readable"))
}

/// The archive that the drill's Core embeds.
#[cfg(feature = "setup-drill")]
pub(crate) fn bundled_runtime() -> Option<&'static [u8]> {
    static ARCHIVE: std::sync::OnceLock<Option<Vec<u8>>> = std::sync::OnceLock::new();
    let read = || {
        let path = std::env::var_os("MEOWCAL_DRILL_BUNDLED_RUNTIME")?;
        Some(std::fs::read(path).expect("drill runtime should be readable"))
    };
    ARCHIVE.get_or_init(read).as_deref()
}

/// Whether Core may start the engine on this host.
pub(crate) const fn engine_supported() -> bool {
    cfg!(any(windows, feature = "setup-drill"))
}

/// Windows runs any extracted file; Unix needs the mode bit.
#[cfg(all(unix, feature = "setup-drill"))]
pub(crate) fn make_executable(path: &std::path::Path) -> std::io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755))
}
