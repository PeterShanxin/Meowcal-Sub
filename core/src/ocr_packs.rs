//! Reviewed PP-OCRv5 models. Only the model is installed in the partition.
use crate::protocol::Error;
use crate::sha256::{digest_reader, encode_hex};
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

    pub(crate) fn charset(&self) -> Result<Vec<String>, String> {
        let text = match self.dictionary.file.as_str() {
            "korean.dict.json" => include_str!("../models/ppocr/packs/korean.dict.json"),
            "eslav.dict.json" => include_str!("../models/ppocr/packs/eslav.dict.json"),
            "cyrillic.dict.json" => include_str!("../models/ppocr/packs/cyrillic.dict.json"),
            "th.dict.json" => include_str!("../models/ppocr/packs/th.dict.json"),
            "devanagari.dict.json" => include_str!("../models/ppocr/packs/devanagari.dict.json"),
            "ta.dict.json" => include_str!("../models/ppocr/packs/ta.dict.json"),
            "te.dict.json" => include_str!("../models/ppocr/packs/te.dict.json"),
            _ => return Err("OCR_PACK_DAMAGED: unknown embedded dictionary".into()),
        };
        if text.len() != self.dictionary.size
            || encode_hex(&digest_reader(&mut text.as_bytes())?) != self.dictionary.sha256
        {
            return Err("OCR_PACK_DAMAGED: embedded dictionary digest mismatch".into());
        }
        let mut entries: Vec<String> = serde_json::from_str(text).map_err(|e| e.to_string())?;
        if entries.len() != self.dictionary.entries {
            return Err("OCR_PACK_CLASS_MISMATCH: embedded dictionary entry count mismatch".into());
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
        storage::install(pack, root, true, progress).await?;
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
                "license": pack.license,
                "installed": pack.installed(root)?
            }))
        })
        .collect()
}

pub(crate) async fn check(
    root: &Path,
    allow_download: bool,
    progress: &(dyn Fn(String) + Send + Sync),
) -> Vec<Value> {
    let mut findings = Vec::new();
    for pack in PACKS.iter() {
        match storage::repair(pack, root, allow_download, progress).await {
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
