// The settings of a PC that never ran the app, and of one where it was used last
// night. The frontend has its own defaults, which the app replaces with the ones in
// Rust before a user sees anything, so the values that differ are read from Rust.

import { readFile } from "node:fs/promises";
import path from "node:path";

/** Reads the first-run values out of the Rust source. Throws when one moved. */
export function firstRunValues(configRust, storeRust) {
  const defaults = /impl Default for AppConfig \{[\s\S]*?\n\}/.exec(configRust)?.[0] ?? "";
  const read = (pattern, text, name) => {
    const value = pattern.exec(text)?.[1];
    if (value === undefined) throw new Error(`The first-run value of ${name} is not where it was.`);
    return value;
  };
  return {
    sourceLanguage: read(/source_language: "([^"]+)"/, defaults, "source_language"),
    targetLanguage: read(/target_language: "([^"]+)"/, defaults, "target_language"),
    findSubtitles: read(/find_subtitles: (true|false)/, defaults, "find_subtitles") === "true",
    autoAreaLimit: Number(read(/auto_area_limit: (\d+)/, defaults, "auto_area_limit")),
    suggestNewPlace:
      read(/suggest_new_place: (true|false)/, defaults, "suggest_new_place") === "true",
    readerChoice: read(
      /AppConfig::default\(\);\s*new\.translation\.ocr\.choice = [\w:]*ReaderChoice::(\w+)/,
      storeRust,
      "the reader choice",
    ).toLowerCase(),
  };
}

export async function firstRunSettings(root, frontendDefaults) {
  const rust = (file) => readFile(path.join(root, "src-tauri/src", file), "utf8");
  const { readerChoice, ...values } = firstRunValues(
    await rust("config.rs"),
    await rust("config_store.rs"),
  );
  const settings = { ...structuredClone(frontendDefaults), ...values };
  settings.translation.ocr.choice = readerChoice;
  return settings;
}

/** What the frontend keeps in the browser storage of someone who used the app before. */
export const USED_BEFORE = {
  "meowcal.setupAcknowledged": "true",
  "meowcal.translatedOnce.v1": "1",
  "meowcal.featureTour.subtitleAreas.v1": "1",
  "meowcal.featureTour.findSubtitles.v1": "1",
  "meowcal.recentLanguages.source": '["ja"]',
};

/** Where a scenario starts: the settings and the browser storage. */
export function startingState(firstRun, { pc }) {
  if (!pc.lastNight) return { settings: firstRun, storage: {} };
  const settings = structuredClone(firstRun);
  settings.sourceLanguage = "ja-JP";
  settings.targetLanguage = pc.locale;
  settings.translation.localEngine.model = "hy-mt";
  return { settings, storage: USED_BEFORE };
}
