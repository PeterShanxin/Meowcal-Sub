//! The mainland-friendly second source for the in-app updater.
//!
//! The installer builds check GitHub first. When GitHub cannot be reached, or
//! the download from it fails, the frontend asks this command to check the
//! release mirror instead. The mirror serves a copy of the same `latest.json`
//! with its installer URLs rewritten to the mirror, so the signatures in it
//! are GitHub's own: the updater still verifies every download against the
//! public key in `tauri.conf.json`, and a mirror cannot hand out a package the
//! release key did not sign.
//!
//! `update_check` describes the update it finds, so the frontend drives it
//! exactly as it drives a GitHub update.

use tauri::{Url, Webview};
use tauri_plugin_updater::UpdaterExt;

use crate::update_check::{check, FoundUpdate};

/// Holds each mirrored release under `v<version>/`, with the Core archive that
/// release pins, published by `.github/workflows/mirror-release.yml`.
pub const MIRROR_BASE_URL: &str = "https://dl.shanxin.dev/meowcal-sub";
/// The mirror copy of the GitHub `latest.json`.
pub const MIRROR_MANIFEST_URL: &str = "https://dl.shanxin.dev/meowcal-sub/latest.json";

const CHECK_FAILED: &str = "Could not check the update mirror. Try again.";

/// Check the mirror for an update newer than the running version.
///
/// Only the installer builds use the in-app updater; Microsoft Store and the
/// portable ZIP have their own channels and never call this.
#[tauri::command]
pub async fn check_mirror_update(
    webview: Webview,
    timeout_ms: u64,
) -> Result<Option<FoundUpdate>, String> {
    if cfg!(any(feature = "store", feature = "portable")) {
        return Err(CHECK_FAILED.into());
    }
    let endpoint = Url::parse(MIRROR_MANIFEST_URL).map_err(|error| {
        tracing::warn!(%error, "The update mirror URL does not parse");
        CHECK_FAILED.to_owned()
    })?;
    let builder = webview
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|error| {
            tracing::warn!(%error, "Could not prepare the update mirror check");
            CHECK_FAILED.to_owned()
        })?;
    tracing::info!("Checking the update mirror");
    check(&webview, builder, timeout_ms).await.map_err(|error| {
        tracing::warn!(%error, "The update mirror check failed");
        CHECK_FAILED.to_owned()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mirror_manifest_is_https_on_the_mirror_host() {
        let url = Url::parse(MIRROR_MANIFEST_URL).unwrap();
        assert_eq!(url.scheme(), "https");
        assert_eq!(url.host_str(), Some("dl.shanxin.dev"));
        assert_eq!(
            MIRROR_MANIFEST_URL,
            format!("{MIRROR_BASE_URL}/latest.json")
        );
    }
}
