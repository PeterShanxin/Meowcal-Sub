//! Subtitle language facts from the pinned Core process (ADR-0011).
use crate::app_state::AppState;
use meowcal_core::language_catalog::PromptName;
use serde::{Deserialize, Serialize};
use tauri::State;
use tokio::sync::OnceCell;

static CATALOG: OnceCell<Catalog> = OnceCell::const_new();

#[derive(Clone, Deserialize)]
#[serde(from = "WireCatalog")]
pub struct Catalog {
    version: u32,
    languages: Vec<Language>,
    packs: Vec<Pack>,
}

#[derive(Deserialize)]
struct WireCatalog {
    version: u32,
    languages: Vec<WireLanguage>,
    #[serde(default)]
    packs: Vec<Pack>,
}

/// A recognizer pack as Core lists it; `tags` name the languages it reads.
#[derive(Clone, Deserialize, Serialize)]
pub struct Pack {
    pub id: String,
    pub size: u64,
    pub installed: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub license: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Language {
    pub tag: String,
    pub aliases: Vec<String>,
    pub english_name: String,
    pub prompt_name: PromptName,
    pub script: String,
    pub translation: bool,
    pub can_read: bool,
    pub readers: Vec<AdmittedReader>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireLanguage {
    tag: String,
    #[serde(default)]
    aliases: Vec<String>,
    english_name: String,
    prompt_name: PromptName,
    script: String,
    translation: bool,
    #[serde(default)]
    readers: Vec<WireReader>,
}

#[derive(Deserialize)]
struct WireReader {
    #[serde(flatten)]
    kind: ReaderKind,
    evidence: String,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum ReaderKind {
    Embedded {
        id: String,
    },
    Pack {
        id: String,
    },
    Windows {
        tag: String,
    },
    #[serde(other)]
    Other,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Reader {
    Embedded,
    Pack {
        id: String,
        installed: bool,
        size: u64,
    },
    Windows {
        tag: String,
    },
}

#[derive(Clone, Debug, Serialize)]
pub struct AdmittedReader {
    #[serde(flatten)]
    pub reader: Reader,
    pub modes: &'static [crate::ocr::ReaderMode],
}

impl From<WireCatalog> for Catalog {
    fn from(wire: WireCatalog) -> Self {
        let languages = wire
            .languages
            .into_iter()
            .map(|entry| {
                let readers: Vec<_> = entry
                    .readers
                    .into_iter()
                    .filter(|r| matches!(r.evidence.as_str(), "shipping" | "admitted"))
                    .filter_map(|r| match r.kind {
                        ReaderKind::Embedded { id } if id == "ppOcrV6" => Some(Reader::Embedded),
                        ReaderKind::Windows { tag } => Some(Reader::Windows { tag }),
                        ReaderKind::Pack { id } => {
                            wire.packs
                                .iter()
                                .find(|p| p.id == id)
                                .map(|p| Reader::Pack {
                                    id,
                                    installed: p.installed,
                                    size: p.size,
                                })
                        }
                        _ => None,
                    })
                    .collect();
                let windows_only = readers.iter().all(|r| matches!(r, Reader::Windows { .. }));
                let readers: Vec<_> = readers
                    .into_iter()
                    .map(|reader| {
                        let modes =
                            crate::ocr::ReaderMode::for_reader(&reader, &entry.tag, windows_only);
                        AdmittedReader { reader, modes }
                    })
                    .collect();
                Language {
                    tag: entry.tag,
                    aliases: entry.aliases,
                    english_name: entry.english_name,
                    prompt_name: entry.prompt_name,
                    script: entry.script,
                    translation: entry.translation,
                    can_read: !readers.is_empty(),
                    readers,
                }
            })
            .collect();
        Self {
            version: wire.version,
            languages,
            packs: wire.packs,
        }
    }
}

impl Catalog {
    pub fn translation_targets(&self) -> impl Iterator<Item = &Language> {
        self.languages.iter().filter(|entry| entry.translation)
    }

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

    pub(crate) fn resolve_target(&self, tag: &str) -> Option<&Language> {
        self.resolve(tag)
            .or_else(|| self.resolve(&crate::ocr::normalize_language_tag(tag)))
            .filter(|language| language.translation)
    }

    pub fn same_language(&self, left: &str, right: &str) -> bool {
        self.resolve(left)
            .is_some_and(|l| self.resolve(right).is_some_and(|r| l.tag == r.tag))
    }
}

/// Production prompts load the pinned catalog before the first completion.
pub(crate) fn cached_language(tag: &str) -> Option<&'static Language> {
    #[cfg(test)]
    let catalog = Some(fixture());
    #[cfg(not(test))]
    let catalog = CATALOG.get();
    catalog.and_then(|catalog| catalog.resolve_target(tag))
}

/// The registry version of the loaded catalog, when it has loaded.
pub(crate) fn registry_version() -> Option<u32> {
    CATALOG.get().map(|catalog| catalog.version)
}

/// Read the stable identity without making a request during a cue or a settings save.
pub(crate) fn canonical_tag(tag: &str) -> &str {
    CATALOG
        .get()
        .and_then(|catalog| catalog.resolve(tag))
        .map_or(tag, |language| &language.tag)
}

pub async fn get() -> Result<&'static Catalog, String> {
    CATALOG.get_or_try_init(read).await
}

/// The pack that Automatic prefers for `language`, if its reader list names one.
pub(crate) async fn preferred_pack(language: &str) -> Result<String, String> {
    let source = get().await?.resolve(language).ok_or("readerUnavailable")?;
    match source
        .readers
        .iter()
        .find(|r| r.modes.contains(&crate::ocr::ReaderMode::Automatic))
        .map(|r| &r.reader)
    {
        Some(Reader::Pack { id, .. }) => Ok(id.clone()),
        _ => Err("readerUnavailable".into()),
    }
}

#[tauri::command]
pub async fn get_subtitle_languages(state: State<'_, AppState>) -> Result<Vec<Language>, String> {
    state.startup_gate.wait_until_ready().await?;
    entries().await
}

/// Every pack Core lists, with its current installed state.
pub(crate) async fn packs() -> Result<Vec<Pack>, String> {
    let catalog = read().await?;
    CATALOG.get_or_init(|| async { catalog.clone() }).await;
    Ok(catalog.packs)
}

pub(crate) async fn entries() -> Result<Vec<Language>, String> {
    let catalog = read().await?;
    // Settings and prompts also resolve aliases after the first picker read.
    CATALOG.get_or_init(|| async { catalog.clone() }).await;
    Ok(catalog.languages)
}

async fn read() -> Result<Catalog, String> {
    let catalog = crate::core_client::read_language_catalog().await?;
    if catalog.version != 1 || catalog.languages.is_empty() {
        return Err("CORE_LANGUAGE_CATALOG_INVALID".into());
    }
    Ok(catalog)
}

#[cfg(test)]
pub(crate) fn fixture() -> &'static Catalog {
    CATALOG.get().unwrap_or_else(|| {
        let _ =
            CATALOG.set(serde_json::from_value(meowcal_core::language_catalog::reply()).unwrap());
        CATALOG.get().unwrap()
    })
}

#[cfg(test)]
pub(crate) async fn verify_released_catalog() {
    let catalog = get().await.expect("released catalog");
    assert!(catalog.same_language("zh-CN", "zh-Hans"));
    assert_eq!(catalog.resolve("zh-TW").unwrap().prompt_name.zh, "繁体中文");
    assert_eq!(catalog.languages.len(), 38);
    assert!(std::ptr::eq(catalog, get().await.unwrap()));
}
