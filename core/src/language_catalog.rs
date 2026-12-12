//! The languages HY-MT translates and the readers that recognize them as
//! subtitle sources (ADR-0011). Core states these facts; clients keep prompt
//! templates, output acceptance and reader choice.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::OnceLock;

pub const CAPABILITY: &str = "languageCatalog";
const SUPPORTED_SCHEMA_VERSION: u32 = 1;
const SHIPPED_CATALOG: &str = include_str!("../config/language-registry.v1.json");

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LanguageCatalog {
    pub schema_version: u32,
    pub source: CatalogSource,
    pub languages: Vec<Language>,
}

/// The model card the prompt names and language codes were taken from.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatalogSource {
    pub model: String,
    pub revision: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Language {
    /// Canonical BCP-47 tag.
    pub tag: String,
    /// Values that released clients store for this language. Compared without
    /// regard to case.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub aliases: Vec<String>,
    /// The HY-MT model card code, where it differs from `tag`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model_code: Option<String>,
    pub english_name: String,
    /// ISO 15924 script code.
    pub script: String,
    pub direction: Direction,
    pub prompt_name: PromptName,
    /// HY-MT translates into this language.
    pub translation: bool,
    /// Readers in preference order. Empty means target only.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub readers: Vec<Reader>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Direction {
    Ltr,
    Rtl,
}

/// The language name HY-MT expects in its Chinese and English prompt templates.
#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct PromptName {
    pub zh: String,
    pub en: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub enum Reader {
    /// A recognizer compiled into Core.
    Embedded {
        id: String,
        evidence: Evidence,
    },
    Pack {
        id: String,
        evidence: Evidence,
    },
    /// Windows OCR; `tag` is the `language` value for `ocrInitialize`.
    Windows {
        tag: String,
        evidence: Evidence,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Evidence {
    /// Behavior released before the catalog existed.
    Shipping,
    /// Passed the multilingual OCR gate.
    Admitted,
}

impl LanguageCatalog {
    pub fn shipped() -> &'static LanguageCatalog {
        static CATALOG: OnceLock<LanguageCatalog> = OnceLock::new();
        CATALOG
            .get_or_init(|| parse(SHIPPED_CATALOG).expect("checked-in language catalog is valid"))
    }

    /// Resolves a canonical tag or an alias, without regard to case.
    pub fn resolve(&self, value: &str) -> Option<&Language> {
        let value = value.trim();
        self.languages.iter().find(|language| {
            language.tag.eq_ignore_ascii_case(value)
                || language
                    .aliases
                    .iter()
                    .any(|alias| alias.eq_ignore_ascii_case(value))
        })
    }
}

/// Catalog fields shared by all installations.
pub fn reply() -> Value {
    let catalog = LanguageCatalog::shipped();
    json!({"version": catalog.schema_version, "languages": catalog.languages})
}

pub(crate) async fn partition_reply(
    root: &std::path::Path,
) -> Result<Value, crate::protocol::Error> {
    #[cfg(feature = "ppocr")]
    let packs = {
        let root = root.to_owned();
        tokio::task::spawn_blocking(move || crate::ocr_packs::catalog(&root))
            .await
            .map_err(|e| e.to_string())??
    };
    #[cfg(not(feature = "ppocr"))]
    let packs = {
        let _ = root;
        Vec::<Value>::new()
    };
    let mut result = reply();
    result["packs"] = Value::Array(packs);
    Ok(result)
}

fn parse(text: &str) -> Result<LanguageCatalog, String> {
    let catalog: LanguageCatalog =
        serde_json::from_str(text).map_err(|error| format!("invalid language catalog: {error}"))?;
    validate(&catalog)?;
    Ok(catalog)
}

fn validate(catalog: &LanguageCatalog) -> Result<(), String> {
    if catalog.schema_version != SUPPORTED_SCHEMA_VERSION {
        return Err(format!(
            "unsupported language catalog schema {}",
            catalog.schema_version
        ));
    }
    let mut names = std::collections::HashSet::new();
    for language in &catalog.languages {
        for name in std::iter::once(&language.tag).chain(&language.aliases) {
            if name.trim().is_empty() || !names.insert(name.to_ascii_lowercase()) {
                return Err(format!("duplicate or empty language name {name:?}"));
            }
        }
        for reader in &language.readers {
            match reader {
                Reader::Embedded { id, .. }
                    if !matches!(
                        serde_json::from_value(Value::String(id.clone())),
                        Ok(crate::ocr::Engine::PpOcrV6)
                    ) =>
                {
                    return Err(format!("{} names unknown recognizer {id:?}", language.tag));
                }
                Reader::Windows { tag, .. } if tag.trim().is_empty() => {
                    return Err(format!("{} has an empty Windows OCR tag", language.tag));
                }
                _ => {}
            }
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "language_catalog_tests.rs"]
mod tests;
