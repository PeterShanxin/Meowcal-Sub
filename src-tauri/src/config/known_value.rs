//! A newer version can write a choice that this one does not have, and people
//! do go back to an earlier version. Reading such a value must cost that one
//! setting. As a parse error it would cost the whole file, and the backup with it.
//! Anything that is not a name is damage, and still fails the file.

use serde::de::DeserializeOwned;
use serde::{Deserialize, Deserializer};

pub(crate) fn or_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: Deserializer<'de>,
    T: DeserializeOwned + Default,
{
    Ok(known(deserializer)?.unwrap_or_default())
}

/// Core's own default engine is Windows OCR, which is not the app's.
pub(super) fn engine_or_default<'de, D>(
    deserializer: D,
) -> Result<meowcal_core::ocr::Engine, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(known(deserializer)?.unwrap_or_else(|| super::OcrConfig::default().engine))
}

fn known<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: DeserializeOwned,
{
    let name = String::deserialize(deserializer)?;
    let known = T::deserialize(serde_json::Value::String(name)).ok();
    if known.is_none() {
        tracing::warn!(
            "config.json has a {} this version does not know; using the default",
            std::any::type_name::<T>()
        );
    }
    Ok(known)
}
