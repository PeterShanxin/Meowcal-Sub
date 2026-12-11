//! Subtitle language facts from the pinned Core process (ADR-0011).
use crate::app_state::AppState;
use meowcal_core::language_catalog::PromptName;
use serde::{Deserialize, Serialize};
use tauri::State;
use tokio::sync::OnceCell;

static CATALOG: OnceCell<Catalog> = OnceCell::const_new();

#[derive(Deserialize)]
pub struct Catalog {
    version: u32,
    languages: Vec<Language>,
}

/// Keep only language facts. Pack installation state in the same reply can change.
#[derive(Serialize, Deserialize)]
#[serde(from = "WireLanguage", rename_all = "camelCase")]
pub struct Language {
    pub tag: String,
    pub aliases: Vec<String>,
    pub english_name: String,
    // The UI names a language from Windows' locale data and falls back to these
    // where that data has no name in the UI language (Tibetan in Chinese, for one).
    pub prompt_name: PromptName,
    pub script: String,
    pub translation: bool,
    pub can_read: bool,
    pub embedded: bool,
    pub windows_tag: Option<String>,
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
    readers: Vec<Reader>,
}

#[derive(Deserialize)]
struct Reader {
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
    Windows {
        tag: String,
    },
    #[serde(other)]
    Other,
}

impl From<WireLanguage> for Language {
    fn from(entry: WireLanguage) -> Self {
        let mut readers = entry
            .readers
            .iter()
            .filter(|r| matches!(r.evidence.as_str(), "shipping" | "admitted"));
        Self {
            tag: entry.tag,
            aliases: entry.aliases,
            english_name: entry.english_name,
            prompt_name: entry.prompt_name,
            script: entry.script,
            translation: entry.translation,
            can_read: readers.clone().next().is_some(),
            embedded: readers
                .clone()
                .any(|r| matches!(&r.kind, ReaderKind::Embedded { id } if id == "ppOcrV6")),
            windows_tag: readers.find_map(|r| match &r.kind {
                ReaderKind::Windows { tag } => Some(tag.clone()),
                _ => None,
            }),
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

/// Read the stable identity without making a request during a cue or a settings save.
pub(crate) fn canonical_tag(tag: &str) -> &str {
    CATALOG
        .get()
        .and_then(|catalog| catalog.resolve(tag))
        .map_or(tag, |language| &language.tag)
}

pub async fn get() -> Result<&'static Catalog, String> {
    CATALOG
        .get_or_try_init(|| async {
            let catalog = crate::core_client::read_language_catalog().await?;
            if catalog.version != 1 || catalog.languages.is_empty() {
                return Err("CORE_LANGUAGE_CATALOG_INVALID".into());
            }
            Ok(catalog)
        })
        .await
}

#[tauri::command]
pub async fn get_subtitle_languages(
    state: State<'_, AppState>,
) -> Result<&'static [Language], String> {
    state.startup_gate.wait_until_ready().await?;
    entries().await
}

pub(crate) async fn entries() -> Result<&'static [Language], String> {
    Ok(&get().await?.languages)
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
