import type { TauriBridgeApi, CaptureRegion } from "../ui/contracts";
import { position, shouldAccept, type PipelinePosition } from "./pipeline-update";

import { hasRecoveryFailure, LATENCY_WINDOW } from "./translation-island";

type Update = PipelinePosition & { updateId?: number; displayState: string; warnings?: string[] };
type Replay = {
  event: "overlay-preparing" | "overlay-preparation-failed" | "overlay-session-started";
  payload: {
    requestId?: string;
    sessionId?: number;
    elapsedMs?: number;
    message?: string;
    sourceLanguage?: string;
    targetLanguage?: string;
  };
  region: CaptureRegion | null;
  interrupted: boolean;
};

export async function cancelPreparation(requestId: string, invoke: TauriBridgeApi["invoke"]) {
  try {
    await invoke("cancel_translation_preparation", { requestId });
  } catch (error) {
    console.warn("Could not cancel translation preparation", error);
  }
}

/** Register before overlay-ready. A live show/hide supersedes a redundant reload replay. */
export async function listenOverlaySession(
  events: TauriBridgeApi["event"],
  visibility: (shown: boolean) => Promise<void>,
  paintLine: (line: Update) => void,
  restore: (snapshot: Replay) => void,
) {
  let synchronized = false;
  // Capture can publish between listener registration and Rust's ready replay.
  // A later unchanged cue must not discard an earlier translated subtitle.
  const earlyLines: Update[] = [];
  await events.listen("translation-update", ({ payload }) => {
    const line = payload as Update;
    if (synchronized) {
      paintLine(line);
      return;
    }
    const next = position(line);
    if (!next) return;
    const previous = earlyLines.at(-1);
    if (previous && !shouldAccept(position(previous), line)) return;
    if (previous && next.sessionId !== previous.sessionId) earlyLines.length = 0;
    // Keep five latency samples and the last occurrence of each native status.
    // Retain engine-recovery warnings even when a later retry merely keeps the text.
    const matches = earlyLines.filter(
      (queued) =>
        queued.displayState === line.displayState &&
        (line.displayState === "translated" ||
          hasRecoveryFailure(queued) === hasRecoveryFailure(line)),
    );
    const limit = line.displayState === "translated" ? LATENCY_WINDOW : 1;
    if (matches.length >= limit) earlyLines.splice(earlyLines.indexOf(matches[0]), 1);
    earlyLines.push(line);
  });
  await events.listen("overlay-visibility", ({ payload }) => {
    synchronized = true;
    earlyLines.length = 0;
    void visibility(Boolean(payload)).catch(console.warn);
  });
  await events.listen("overlay-restored", ({ payload }) => {
    if (synchronized) return;
    synchronized = true;
    restore(payload as Replay);
    for (const line of earlyLines) paintLine(line);
    earlyLines.length = 0;
  });
}
