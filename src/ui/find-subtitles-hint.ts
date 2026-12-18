import type { UiSnapshot } from "./contracts";

/** Set once the user has read, or used, automatic subtitle finding. */
export const FIND_HINT_KEY = "meowcal.findSubtitlesHintSeen";

/**
 * Starting without choosing an area is new to someone who has used Meowcal
 * before, and unexplained to someone who has not. Say what Start does once,
 * until they acknowledge it or start that way.
 */
export function showsFindHint(snapshot: UiSnapshot): boolean {
  return (
    snapshot.settings.findSubtitles &&
    !snapshot.running &&
    snapshot.busy === "idle" &&
    localStorage.getItem(FIND_HINT_KEY) !== "1"
  );
}

export function acknowledgeFindHint(): void {
  localStorage.setItem(FIND_HINT_KEY, "1");
}
