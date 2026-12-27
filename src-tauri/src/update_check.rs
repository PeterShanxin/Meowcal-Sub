//! Asks an update source whether a newer version exists.
//!
//! The updater plugin has a `check` command, but every update that it finds takes
//! the app apart before Windows has accepted the installer. The checks here attach
//! `update_handoff::before_exit` instead, so a refused installer leaves an app that
//! can say so.
//!
//! The result has the shape of the plugin's own `check`, and the update it
//! describes lives in the same resource table, so the frontend wraps it in the
//! plugin's `Update` class.

use std::time::Duration;

use tauri::{Manager, ResourceId, Webview};
use tauri_plugin_updater::{UpdaterBuilder, UpdaterExt};

/// Bounds on the per-request timeout the frontend asks for, so a bad value
/// cannot make the check either instant or endless.
const MIN_TIMEOUT_MS: u64 = 1_000;
const MAX_TIMEOUT_MS: u64 = 30_000;

#[derive(Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FoundUpdate {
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

/// The manifest's own publish date, as written. The frontend never reads it, so
/// the raw string is enough.
fn publish_date(raw_json: &serde_json::Value) -> Option<String> {
    raw_json
        .get("pub_date")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned)
}

/// Check the source `builder` names for an update newer than the running version.
pub(crate) async fn check(
    webview: &Webview,
    builder: UpdaterBuilder,
    timeout_ms: u64,
) -> tauri_plugin_updater::Result<Option<FoundUpdate>> {
    let update = builder
        .timeout(clamp_timeout(timeout_ms))
        .on_before_exit(crate::update_handoff::before_exit(webview.app_handle()))
        .build()?
        .check()
        .await?;
    Ok(update.map(|update| FoundUpdate {
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        date: publish_date(&update.raw_json),
        body: update.body.clone(),
        raw_json: update.raw_json.clone(),
        rid: webview.resources_table().add(update),
    }))
}

/// Check the endpoint in `tauri.conf.json`, the GitHub release feed.
///
/// `checkErrorKind` in `update-state.ts` reads the message to tell a connection
/// problem from a broken feed.
#[tauri::command]
pub async fn check_update(
    webview: Webview,
    timeout_ms: u64,
) -> Result<Option<FoundUpdate>, String> {
    if cfg!(any(feature = "store", feature = "portable")) {
        return Err("Updates come from another channel.".into());
    }
    check(&webview, webview.updater_builder(), timeout_ms)
        .await
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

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
