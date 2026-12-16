//! Settings commands for cloud name detection. The key goes in once and is
//! never read back to the page; the page only learns whether one is stored.

use super::client::{CloudDetector, CloudError};
use super::prompt::DetectionBatch;
use super::{key_slot, secret, NameCloudConfig, Preset, PRESETS};
use crate::names::SourceScript;
use serde::Serialize;

/// The key's entry, from the provider and, for a custom one, its address.
fn slot(provider: &str, base_url: Option<String>) -> Result<String, String> {
    key_slot(provider, base_url.as_deref().unwrap_or_default())
        .ok_or_else(|| "unknown provider or address".to_string())
}

#[tauri::command]
pub async fn name_cloud_presets() -> Vec<Preset> {
    PRESETS.to_vec()
}

#[tauri::command]
pub async fn name_cloud_key_status(
    provider: String,
    base_url: Option<String>,
) -> Result<bool, String> {
    Ok(secret::load_key(&slot(&provider, base_url)?)?.is_some())
}

#[tauri::command]
pub async fn name_cloud_key_save(
    provider: String,
    base_url: Option<String>,
    key: String,
) -> Result<(), String> {
    secret::save_key(&slot(&provider, base_url)?, &key)
}

#[tauri::command]
pub async fn name_cloud_key_clear(
    provider: String,
    base_url: Option<String>,
) -> Result<(), String> {
    secret::delete_key(&slot(&provider, base_url)?)
}

/// What one test request showed.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum CheckResult {
    Ok,
    NoKey,
    BadAddress,
    Refused,
    Limited,
    Failed,
}

/// Sends one made-up line with the saved key, so the user knows the key and
/// model work before a session relies on them. No subtitle text is sent.
#[tauri::command]
pub async fn name_cloud_check(config: NameCloudConfig) -> Result<CheckResult, String> {
    let mut config = config;
    config.normalize();
    let Some(endpoint) = config.resolve() else {
        return Ok(CheckResult::BadAddress);
    };
    let Some(key) = secret::load_key(&endpoint.key_slot)? else {
        return Ok(CheckResult::NoKey);
    };
    let detector = match CloudDetector::new(endpoint, key) {
        Ok(detector) => detector,
        Err(_) => return Ok(CheckResult::Failed),
    };
    let batch = DetectionBatch {
        source: SourceScript::English,
        newest: vec!["Captain Mira Holt, the ship is ready.".into()],
        earlier: Vec::new(),
    };
    Ok(match detector.detect(&batch).await {
        Ok(_) => CheckResult::Ok,
        Err(CloudError::Refused) => CheckResult::Refused,
        Err(CloudError::Limited) => CheckResult::Limited,
        Err(CloudError::Failed(_)) => CheckResult::Failed,
    })
}
