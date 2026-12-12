//! Reviewed PP-OCRv5 models and their ordered dictionaries.
use crate::protocol::Error;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

#[path = "ocr_pack_import.rs"]
mod import;
#[path = "ocr_pack_storage.rs"]
mod storage;
pub(crate) use import::prepare;
pub(crate) use storage::{readers_busy, PackLease};

#[derive(Clone, Deserialize)]
pub(super) struct Pin {
    pub url: String,
    #[serde(rename = "fallbackUrl")]
    pub fallback_url: Option<String>,
    pub size: u64,
    pub sha256: String,
}

#[derive(Clone, Deserialize)]
struct Dictionary {
    file: String,
    entries: usize,
    size: usize,
    sha256: String,
    #[cfg(test)]
    source: Pin,
}

#[derive(Clone, Deserialize)]
pub(crate) struct Pack {
    pub id: String,
    pub script: String,
    pub model: Pin,
    dictionary: Dictionary,
    tags: Vec<String>,
    license: String,
}

pub(crate) static PACKS: LazyLock<Vec<Pack>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../config/ocr-packs.v1.json"))
        .expect("checked-in OCR pack manifest")
});

pub(crate) fn lookup(id: &str) -> Result<&'static Pack, Error> {
    PACKS
        .iter()
        .find(|p| p.id == id)
        .ok_or_else(|| Error::new("OCR_PACK_UNKNOWN", "Unknown recognition pack"))
}

impl Pack {
    fn identity_name(&self) -> String {
        format!("{}-{}", self.id, self.model.sha256)
    }

    fn slot(&self, root: &Path) -> PathBuf {
        root.join("ocr-packs").join(self.identity_name())
    }

    fn embedded_dictionary(&self) -> Result<&'static str, String> {
        Ok(match self.dictionary.file.as_str() {
            "korean.dict.json" => include_str!("../models/ppocr/packs/korean.dict.json"),
            "eslav.dict.json" => include_str!("../models/ppocr/packs/eslav.dict.json"),
            "cyrillic.dict.json" => include_str!("../models/ppocr/packs/cyrillic.dict.json"),
            "th.dict.json" => include_str!("../models/ppocr/packs/th.dict.json"),
            "devanagari.dict.json" => include_str!("../models/ppocr/packs/devanagari.dict.json"),
            "ta.dict.json" => include_str!("../models/ppocr/packs/ta.dict.json"),
            "te.dict.json" => include_str!("../models/ppocr/packs/te.dict.json"),
            "arabic.dict.json" => include_str!("../models/ppocr/packs/arabic.dict.json"),
            _ => return Err("OCR_PACK_DAMAGED: unknown embedded dictionary".into()),
        })
    }

    pub(crate) fn charset(&self, root: &Path) -> Result<Vec<String>, String> {
        let bytes = self.read_dictionary(root)?;
        let mut entries: Vec<String> = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        if entries.len() != self.dictionary.entries {
            return Err(
                "OCR_PACK_CLASS_MISMATCH: installed dictionary entry count mismatch".into(),
            );
        }
        entries.push(" ".into());
        Ok(entries)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct PackId {
    id: String,
}

pub(crate) async fn manage(
    method: &str,
    params: Map<String, Value>,
    root: &Path,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Result<Value, Error> {
    let options: PackId = serde_json::from_value(Value::Object(params))
        .map_err(|_| Error::new("INVALID_PARAMS", "Expected a recognition pack id"))?;
    let pack = lookup(&options.id)?;
    import::snapshot(root, &PACKS, true).await?;
    if method == "ocrPackInstall" {
        storage::install(pack, root, progress).await?;
    } else {
        storage::remove(pack, root).await?;
    }
    Ok(json!({}))
}

pub(crate) fn catalog(root: &Path) -> Result<Vec<Value>, String> {
    PACKS
        .iter()
        .map(|pack| {
            Ok(json!({
                "id": pack.id,
                "size": pack.model.size,
                "tags": pack.tags,
                "script": pack.script,
                "license": pack.license,
                "installed": pack.installed(root)?
            }))
        })
        .collect()
}

pub(crate) async fn check(root: &Path) -> Vec<Value> {
    let mut findings = Vec::new();
    for pack in PACKS.iter() {
        match storage::repair(pack, root).await {
            Ok(None) => (),
            Ok(Some(state)) => findings.push(json!({"id":pack.id,"state":state})),
            Err(detail) => findings.push(json!({"id":pack.id,"state":"failed","detail":detail})),
        }
    }
    findings
}

#[cfg(test)]
#[path = "ocr_pack_storage_tests.rs"]
pub(crate) mod tests;

#[cfg(test)]
#[path = "ocr_pack_mirror_tests.rs"]
mod mirror_tests;

#[cfg(test)]
mod manifest_tests {
    use super::*;
    use crate::sha256::{digest_reader, encode_hex};

    #[test]
    fn manifest_pins_the_reviewed_files_dictionaries_and_registry_tags() {
        let expected = [
            ("korean", 11945),
            ("eslav", 517),
            ("cyrillic", 850),
            ("th", 524),
            ("devanagari", 568),
            ("ta", 513),
            ("te", 540),
            ("arabic", 747),
        ];
        assert_eq!(PACKS.len(), expected.len());
        for language in &crate::language_catalog::LanguageCatalog::shipped().languages {
            for reader in &language.readers {
                if let crate::language_catalog::Reader::Pack { id, .. } = reader {
                    assert!(lookup(id).unwrap().tags.contains(&language.tag));
                }
            }
        }
        let spike = include_str!("../../docs/plans/2026-12-11-ocr-language-pack-spike.md");
        for (id, count) in expected {
            let pack = lookup(id).unwrap();
            let text = pack.embedded_dictionary().unwrap();
            assert_eq!(text.len(), pack.dictionary.size);
            assert_eq!(
                encode_hex(&digest_reader(&mut text.as_bytes()).unwrap()),
                pack.dictionary.sha256
            );
            let entries: Vec<String> = serde_json::from_str(text).unwrap();
            assert_eq!(entries.len(), count);
            assert_eq!(pack.dictionary.entries, count);
            assert_eq!(pack.license, "Apache-2.0");
            for pin in [&pack.model, &pack.dictionary.source] {
                let row = spike.lines().find(|line| line.contains(&pin.url)).unwrap();
                assert!(row.contains(&pin.sha256));
                assert_eq!(
                    row.split('|')
                        .nth(3)
                        .unwrap()
                        .trim()
                        .replace(',', "")
                        .parse::<u64>()
                        .unwrap(),
                    pin.size
                );
                let revision = pin
                    .url
                    .split("/resolve/")
                    .nth(1)
                    .unwrap()
                    .split('/')
                    .next()
                    .unwrap();
                assert_eq!(revision.len(), 40);
                assert!(revision.bytes().all(|c| c.is_ascii_hexdigit()));
            }
            for tag in &pack.tags {
                let language = crate::language_catalog::LanguageCatalog::shipped()
                    .resolve(tag)
                    .unwrap();
                assert_eq!(language.tag, *tag);
                assert_eq!(language.script, pack.script);
            }
        }
    }
}
