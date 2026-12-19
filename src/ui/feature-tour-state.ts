import type { UiSnapshot } from "./contracts";
import { SETUP_DONE_KEY } from "./setup-plan";

/** Set once the user has finished or skipped the automatic-finding tour. */
export const FEATURE_TOUR_KEY = "meowcal.featureTour.findSubtitles.v1";

/**
 * Offer the tour once, on an idle Home screen after first-time setup. A running
 * session or a pending operation owns the user's attention.
 */
export function showsFeatureTour(snapshot: UiSnapshot): boolean {
  return (
    snapshot.screen === "home" &&
    snapshot.settingsRead === "ready" &&
    !snapshot.running &&
    snapshot.busy === "idle" &&
    localStorage.getItem(SETUP_DONE_KEY) === "true" &&
    localStorage.getItem(FEATURE_TOUR_KEY) !== "1"
  );
}

export function completeFeatureTour(): void {
  localStorage.setItem(FEATURE_TOUR_KEY, "1");
}
