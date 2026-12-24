//! Settings files that released versions wrote, each with every setting changed
//! from its default. `tests/fixtures/settings/README.md` says how they were made.

use super::load_durable;
use crate::config::AppConfig;
use crate::config_store::Recovery;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Settings that moved: the old path and where the value is now.
const MOVED: &[(&str, &str)] = &[
    // "Foundry" left the names in 0.15.0; 0.6.10 already read both.
    (
        "/translation/enableFoundryLocal",
        "/translation/enableLocalEngine",
    ),
    ("/translation/foundryLocal", "/translation/localEngine"),
];

/// Settings that were taken out on purpose, and the change that did it.
const RETIRED: &[(&str, &str)] = &[
    ("/translation/enableContextAware", "#597"),
    ("/translation/contextLevel", "#597"),
    ("/translation/contextRecentCount", "#597"),
    ("/translation/contextBudgetPercent", "#597"),
    ("/translation/contextSummaryCooldownMs", "#597"),
    ("/translation/contextBufferSize", "#597"),
];

/// Keys the Rust side carries for the frontend, and two that nothing ever acted
/// on. Any other key without a field is one this version stopped reading.
const NOT_READ_HERE: &[&str] = &[
    "/appearance",
    "/autoCheckUpdates",
    "/lastUpdateCheckTimeMs",
    "/autoStart",
    "/startWithWindows",
];

fn fixtures() -> BTreeMap<(u32, u32, u32), (String, Value)> {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/settings");
    std::fs::read_dir(dir)
        .unwrap()
        .map(|entry| entry.unwrap().path())
        .filter(|path| path.extension().is_some_and(|kind| kind == "json"))
        .map(|path| {
            let name = path.file_stem().unwrap().to_string_lossy().to_string();
            let version: Vec<u32> = name
                .trim_start_matches('v')
                .split('.')
                .map(|part| part.parse().unwrap())
                .collect();
            let settings = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
            ((version[0], version[1], version[2]), (name, settings))
        })
        .collect()
}

fn leaves(value: &Value, path: String, found: &mut BTreeMap<String, Value>) {
    match value {
        Value::Object(map) if !map.is_empty() => {
            for (key, value) in map {
                leaves(value, format!("{path}/{key}"), found);
            }
        }
        _ => {
            found.insert(path, value.clone());
        }
    }
}

fn settings_of(value: &Value) -> BTreeMap<String, Value> {
    let mut found = BTreeMap::new();
    leaves(value, String::new(), &mut found);
    found
}

fn load(name: &str, settings: &Value) -> AppConfig {
    let dir = std::env::temp_dir().join(format!("meowcal-config-history-{name}"));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path: PathBuf = dir.join("config.json");
    std::fs::write(&path, settings.to_string()).unwrap();
    let (config, recovery) = load_durable(&path);
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(recovery, Recovery::None, "{name} should load normally");
    config
}

fn now_at(path: &str) -> String {
    MOVED
        .iter()
        .find_map(|(old, new)| path.strip_prefix(old).map(|rest| format!("{new}{rest}")))
        .unwrap_or_else(|| path.to_string())
}

#[test]
fn an_upgrade_from_any_release_keeps_every_setting() {
    for (name, written) in fixtures().into_values() {
        let loaded = load(&name, &written);
        let unread: Vec<String> = (loaded.unmodelled.keys().map(|key| format!("/{key}")))
            .chain((loaded.overlay.unmodelled.keys()).map(|key| format!("/overlay/{key}")))
            .filter(|path| !NOT_READ_HERE.contains(&path.as_str()))
            .collect();
        assert!(
            unread.is_empty(),
            "Settings from {name} are on disk but no field reads them: {unread:?}"
        );
        let loaded = settings_of(&serde_json::to_value(loaded).unwrap());
        let lost: Vec<String> = settings_of(&written)
            .into_iter()
            .filter(|(path, _)| !RETIRED.iter().any(|(retired, _)| path == retired))
            .filter(|(path, value)| loaded.get(&now_at(path)) != Some(value))
            .map(|(path, value)| {
                let now = loaded.get(&now_at(&path));
                format!("{path} was {value}, is {now:?}")
            })
            .collect();
        assert!(
            lost.is_empty(),
            "Settings from {name} are lost. Read the old spelling, or list the path in MOVED \
             or RETIRED:\n{}",
            lost.join("\n")
        );
    }
}

/// A setting nobody added to a fixture is one no upgrade test covers.
#[test]
fn the_newest_fixture_changes_every_setting_this_version_writes() {
    let (_, (name, written)) = fixtures().pop_last().unwrap();
    let written = settings_of(&written);
    let default = settings_of(&serde_json::to_value(AppConfig::default()).unwrap());
    let missing: Vec<&String> = default
        .iter()
        .filter(|(path, default)| {
            // An unset group, such as an area, is one `null` until it is filled in.
            let filled = format!("{path}/");
            written.get(*path).is_none_or(|value| value == *default)
                && !written.keys().any(|key| key.starts_with(&filled))
        })
        .map(|(path, _)| path)
        .collect();
    // Normal mode always turns these two back.
    let fixed = [
        "/translation/enableLocalEngine",
        "/translation/allowMockFallback",
    ];
    let missing: Vec<&&String> = missing
        .iter()
        .filter(|path| !fixed.contains(&path.as_str()))
        .collect();
    assert!(
        missing.is_empty(),
        "Not in {name}.json with a changed value: {missing:?}. Copy it to the version these \
         settings first ship in, and add them there."
    );
}

#[test]
fn a_choice_only_a_newer_version_has_costs_that_choice_alone() {
    let (_, (name, written)) = fixtures().pop_last().unwrap();
    let default = serde_json::to_value(AppConfig::default()).unwrap();
    for path in [
        "/uiLanguage",
        "/logging/level",
        "/overlay/plateInitialPosition",
        "/translation/ocr/validationStrictness",
        "/translation/ocr/choice",
        "/translation/ocr/engine",
    ] {
        let mut newer = written.clone();
        *newer.pointer_mut(path).unwrap() = json!("fromANewerVersion");
        let loaded = serde_json::to_value(load(&format!("{name}-newer"), &newer)).unwrap();
        assert_eq!(loaded.pointer(path), default.pointer(path), "{path}");
        assert_eq!(loaded["sourceLanguage"], written["sourceLanguage"]);
        assert_eq!(
            loaded["overlay"]["fontSize"],
            written["overlay"]["fontSize"]
        );
    }
}
