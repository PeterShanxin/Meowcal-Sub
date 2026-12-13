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
//! The result has the same shape as the updater plugin's own `check` command,
//! and the update it describes lives in the same resource table, so the
//! frontend drives it with the plugin's `Update` class exactly as it drives a
//! GitHub update.

use std::time::Duration;

use tauri::{Manager, ResourceId, Url, Webview};
use tauri_plugin_updater::UpdaterExt;

/// The mirror copy of the GitHub `latest.json`, published by
/// `.github/workflows/mirror-release.yml`.
pub const MIRROR_MANIFEST_URL: &str = "https://dl.shanxin.dev/meowcal-sub/latest.json";

/// Bounds on the per-request timeout the frontend asks for, so a bad value
/// cannot make the check either instant or endless.
const MIN_TIMEOUT_MS: u64 = 1_000;
const MAX_TIMEOUT_MS: u64 = 30_000;

const CHECK_FAILED: &str = "Could not check the update mirror. Try again.";

/// What the updater plugin's `check` command returns, so the frontend can wrap
/// it in the plugin's `Update` class.
#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MirrorUpdate {
    rid: ResourceId,
    current_version: String,
    version: String,
    date: Option<String>,
    body: Option<String>,
    raw_json: serde_json::Value,
}

fn clamp_timeout(timeout_ms: u64) -> Duration {
    Duration::from_millis(timeout_ms.clamp(MIN_TIMEOUT_MS, MAX_TIMEOUT_MS))
}

/// The manifest's own publish date, as written. The plugin's `check` reformats
/// its parsed copy; the frontend never reads it, so the raw string is enough.
fn publish_date(raw_json: &serde_json::Value) -> Option<String> {
    raw_json
        .get("pub_date")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned)
}

/// Check the mirror for an update newer than the running version.
///
/// Only the installer builds use the in-app updater; Microsoft Store and the
/// portable ZIP have their own channels and never call this.
#[tauri::command]
pub async fn check_mirror_update(
    webview: Webview,
    timeout_ms: u64,
) -> Result<Option<MirrorUpdate>, String> {
    if cfg!(any(feature = "store", feature = "portable")) {
        return Err(CHECK_FAILED.into());
    }
    let endpoint = Url::parse(MIRROR_MANIFEST_URL).map_err(|error| {
        tracing::warn!(%error, "The update mirror URL does not parse");
        CHECK_FAILED.to_owned()
    })?;
    let updater = webview
        .updater_builder()
        .endpoints(vec![endpoint])
        .and_then(|builder| builder.timeout(clamp_timeout(timeout_ms)).build())
        .map_err(|error| {
            tracing::warn!(%error, "Could not prepare the update mirror check");
            CHECK_FAILED.to_owned()
        })?;
    tracing::info!("Checking the update mirror");
    let update = updater.check().await.map_err(|error| {
        tracing::warn!(%error, "The update mirror check failed");
        CHECK_FAILED.to_owned()
    })?;
    let Some(update) = update else {
        return Ok(None);
    };
    let current_version = update.current_version.clone();
    let version = update.version.clone();
    let date = publish_date(&update.raw_json);
    let body = update.body.clone();
    let raw_json = update.raw_json.clone();
    let rid = webview.resources_table().add(update);
    Ok(Some(MirrorUpdate {
        rid,
        current_version,
        version,
        date,
        body,
        raw_json,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mirror_manifest_is_https_on_the_mirror_host() {
        let url = Url::parse(MIRROR_MANIFEST_URL).unwrap();
        assert_eq!(url.scheme(), "https");
        assert_eq!(url.host_str(), Some("dl.shanxin.dev"));
        assert!(url.path().ends_with("/latest.json"));
    }

    #[test]
    fn timeout_is_clamped_to_a_sane_window() {
        assert_eq!(clamp_timeout(0), Duration::from_millis(MIN_TIMEOUT_MS));
        assert_eq!(clamp_timeout(8_000), Duration::from_millis(8_000));
        assert_eq!(
            clamp_timeout(u64::MAX),
            Duration::from_millis(MAX_TIMEOUT_MS)
        );
    }

    #[test]
    fn publish_date_is_read_from_the_manifest() {
        let raw = serde_json::json!({ "pub_date": "2026-12-13T05:00:00Z" });
        assert_eq!(publish_date(&raw).as_deref(), Some("2026-12-13T05:00:00Z"));
        assert_eq!(publish_date(&serde_json::json!({})), None);
    }
}
