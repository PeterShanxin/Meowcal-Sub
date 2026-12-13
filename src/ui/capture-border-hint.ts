import type { UiSnapshot } from "./contracts";

/** Set once the user acknowledges the Windows 10 capture border explanation. */
export const CAPTURE_BORDER_HINT_KEY = "meowcal.captureBorderHintSeen";

/**
 * Windows 10 draws a yellow border around a running capture and Meowcal cannot
 * hide it. Explain that once, while the first session runs, then never again.
 */
export function showsCaptureBorderHint(snapshot: UiSnapshot): boolean {
  return (
    snapshot.running &&
    snapshot.captureBorder === true &&
    localStorage.getItem(CAPTURE_BORDER_HINT_KEY) !== "1"
  );
}

export function acknowledgeCaptureBorderHint(): void {
  localStorage.setItem(CAPTURE_BORDER_HINT_KEY, "1");
}
