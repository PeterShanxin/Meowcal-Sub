import type { UiSnapshot } from "./contracts";
import { SETUP_DONE_KEY } from "./setup-plan";

export type TourName = "find" | "areas";

/** Set once the user has finished or skipped a tour, in the order they are offered. */
export const TOUR_KEYS: Record<TourName, string> = {
  areas: "meowcal.featureTour.subtitleAreas.v1",
  find: "meowcal.featureTour.findSubtitles.v1",
};

/**
 * The tour to offer on an idle Home screen after first-time setup, if one has
 * not been seen yet. A running session or a pending operation owns the user's
 * attention.
 */
export function dueTour(snapshot: UiSnapshot): TourName | null {
  const idle =
    snapshot.screen === "home" &&
    snapshot.settingsRead === "ready" &&
    !snapshot.running &&
    snapshot.busy === "idle" &&
    localStorage.getItem(SETUP_DONE_KEY) === "true";
  if (!idle) return null;
  return (
    (Object.keys(TOUR_KEYS) as TourName[]).find(
      (name) => localStorage.getItem(TOUR_KEYS[name]) !== "1",
    ) ?? null
  );
}

export function completeTour(name: TourName): void {
  localStorage.setItem(TOUR_KEYS[name], "1");
}
