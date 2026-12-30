import type { AppSettings } from "./contracts";
import type { HomeOverlayPatch } from "./settings-writer";
import { getLocale, t } from "../i18n";

/** What each subtitle style edit is called on its page. */
export const overlayNames: Record<keyof HomeOverlayPatch, string> = {
  fontSize: "Text size",
  textColor: "Text color",
  lightBackground: "Background",
  plateOpacity: "Background opacity",
  plateInitialPosition: "Subtitle position",
  showInScreenCapture: "Show overlay in recordings and streams",
  showDiagnostics: "Show subtitle diagnostics",
};

const settingNames: ReadonlyArray<[string, (settings: AppSettings) => unknown]> = [
  ["Languages", (s) => [s.sourceLanguage, s.targetLanguage]],
  ["Keep names consistent", (s) => s.translation.keepNames],
  ["Improve name recognition with cloud AI", (s) => s.translation.nameCloud],
  ["Translate any text", (s) => s.translation.translateAllOcrText],
  ["CPU compatibility mode", (s) => s.translation.localEngine.cpuOnly],
  ["GPU text detection", (s) => s.translation.ocr.gpuDetection],
  ["Text recognition", (s) => ({ ...s.translation.ocr, gpuDetection: null })],
  ["Find subtitles automatically", (s) => s.findSubtitles],
  ["Stop finding at this many areas", (s) => s.autoAreaLimit],
  ["Moved subtitle alerts", (s) => s.suggestNewPlace],
  ["Theme", (s) => s.appearance.family],
  ["Light or dark", (s) => s.appearance.mode],
  ["Palette", (s) => s.appearance.theme],
  ["Reduce motion", (s) => s.appearance.reduceMotion],
  ["Automatically check for updates", (s) => s.autoCheckUpdates],
  ["Log level", (s) => s.logging.level],
];

/** Names what differs, by the labels in Settings. */
export function changedSettings(before: AppSettings, after: AppSettings): string[] {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const names = settingNames
    .filter(([, read]) => !same(read(before), read(after)))
    .map(([name]) => name);
  // An edit that has no name of its own must still be reported.
  return names.length || same({ ...before, overlay: null }, { ...after, overlay: null })
    ? names
    : ["Settings"];
}

/** `inUse`: the app runs with the change, and only the file is behind. */
export function unsavedMessage(names: readonly string[], inUse: boolean): string {
  if (!names.length) return t("Changes aren’t saved. Retry to keep your settings.");
  const settings = new Intl.ListFormat(getLocale()).format(names.map((name) => t(name)));
  return inUse
    ? t("Not saved: {settings}. In use for now, but it may change back when Meowcal Sub closes.", {
        settings,
      })
    : t("Not saved: {settings}.", { settings });
}
