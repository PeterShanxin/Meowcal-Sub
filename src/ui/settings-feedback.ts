import type { AppSettings, UiSnapshot } from "./contracts";
import { mergeSettings } from "./settings-defaults";
import {
  ensureDistinctLanguagePair,
  sourceLanguages,
  loadLanguageCatalog,
  reloadLanguageCatalog,
} from "./languages";

export async function refreshLanguageCatalog(
  owner: {
    current(): UiSnapshot;
    publish(patch: Partial<UiSnapshot>): void;
  },
  refresh = false,
): Promise<void> {
  if (!refresh && sourceLanguages.length) return;
  if (await (refresh ? reloadLanguageCatalog() : loadLanguageCatalog())) {
    owner.publish({ settings: ensureDistinctLanguagePair(owner.current().settings) });
  }
}

/** A focus refresh may finish after the user has edited and saved a newer value. */
export function settingsAfterRefresh(
  before: UiSnapshot,
  current: UiSnapshot,
  stored: Partial<AppSettings> | null,
): Partial<UiSnapshot> {
  if (
    !stored ||
    before.settings !== current.settings ||
    before.settingsSave.kind !== "idle" ||
    current.settingsSave.kind !== "idle"
  )
    return {};
  const settings = mergeSettings(stored);
  if (current.settingsRead === "error") return { settings, settingsRead: "ready" };
  return {
    settings: {
      ...current.settings,
      sourceLanguage: settings.sourceLanguage,
      targetLanguage: settings.targetLanguage,
      overlay: settings.overlay,
    },
  };
}
