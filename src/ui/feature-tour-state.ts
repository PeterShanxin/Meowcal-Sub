import type { UiSnapshot } from "./contracts";
import { SETUP_DONE_KEY } from "./setup-plan";

export type TourName = "find" | "areas";

/** Set once the user has finished or skipped a tour. */
export const TOUR_KEYS: Record<TourName, string> = {
  areas: "meowcal.featureTour.subtitleAreas.v1",
  find: "meowcal.featureTour.findSubtitles.v1",
};

export function tourSeen(name: TourName): boolean {
  return localStorage.getItem(TOUR_KEYS[name]) === "1";
}

/**
 * Whether Home may open the areas tour by itself. It explains more areas and
 * how to arrange translations, so it waits until this run has shown one and
 * Home is idle again. A session, a pending operation or an error owns the
 * user's attention.
 */
export function areasTourDue(snapshot: UiSnapshot): boolean {
  return (
    snapshot.translated === true &&
    snapshot.screen === "home" &&
    snapshot.settingsRead === "ready" &&
    !snapshot.running &&
    !snapshot.error &&
    snapshot.busy === "idle" &&
    localStorage.getItem(SETUP_DONE_KEY) === "true" &&
    !tourSeen("areas")
  );
}

export function completeTour(name: TourName): void {
  localStorage.setItem(TOUR_KEYS[name], "1");
}
