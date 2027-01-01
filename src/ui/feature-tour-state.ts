import type { UiSnapshot } from "./contracts";
import { pendingSettingsRecovery } from "./settings-recovery-state";
import { SETUP_DONE_KEY } from "./setup-plan";

export type TourName = "find" | "areas";

/** Set once the user has finished or skipped a tour, in the order they are offered. */
export const TOUR_KEYS: Record<TourName, string> = {
  areas: "meowcal.featureTour.subtitleAreas.v1",
  find: "meowcal.featureTour.findSubtitles.v1",
};

/** Set by the first translated line, so an app closed straight after it offers the tours next time. */
export const TRANSLATED_KEY = "meowcal.translatedOnce.v1";

/** Set by "More features": someone who looks for features is not shown them unasked. */
export const GUIDES_OPENED_KEY = "meowcal.featureGuidesOpened.v1";

export function recordTranslation(): void {
  if (localStorage.getItem(TRANSLATED_KEY) !== "1") localStorage.setItem(TRANSLATED_KEY, "1");
}

export function guidesOpened(): boolean {
  return localStorage.getItem(GUIDES_OPENED_KEY) === "1";
}

export function tourSeen(name: TourName): boolean {
  return localStorage.getItem(TOUR_KEYS[name]) === "1";
}

/**
 * The tour Home opens by itself, if one has not been seen yet. The tours are
 * about a session's areas, so they wait until one has shown a translation and
 * Home is idle, in this run or a later one. A session, a pending operation, an
 * error or recovered settings own the user's attention.
 */
export function dueTour(snapshot: UiSnapshot): TourName | null {
  const idle =
    snapshot.screen === "home" &&
    snapshot.settingsRead === "ready" &&
    !["folderMissing", "busy"].includes(snapshot.engine?.phase ?? "") &&
    !snapshot.running &&
    !snapshot.error &&
    !pendingSettingsRecovery(snapshot) &&
    snapshot.busy === "idle" &&
    localStorage.getItem(SETUP_DONE_KEY) === "true" &&
    !guidesOpened() &&
    localStorage.getItem(TRANSLATED_KEY) === "1";
  if (!idle) return null;
  return (Object.keys(TOUR_KEYS) as TourName[]).find((name) => !tourSeen(name)) ?? null;
}

export function completeTour(name: TourName): void {
  localStorage.setItem(TOUR_KEYS[name], "1");
}
