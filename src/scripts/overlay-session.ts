import { describeError } from "../ui/error-copy";
import type { TauriBridgeApi } from "../ui/contracts";
import type { AreasSnapshot } from "./area-layout";
import { position, shouldAccept, type PipelinePosition } from "./pipeline-update";

type Update = PipelinePosition & {
  updateId?: number;
  areaId?: number;
  displayState: string;
  warnings?: string[];
};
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
  areas: AreasSnapshot;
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
  // Each area keeps its own latest line: one area's update says nothing about another's.
  const latest = new Map<number | undefined, Update>();
  await events.listen("translation-update", ({ payload }) => {
    const line = payload as Update;
    if (synchronized) {
      paintLine(line);
      return;
    }
    const held = latest.get(line.areaId);
    if (position(line) && shouldAccept(held ? position(held) : null, line))
      latest.set(line.areaId, line);
  });
  await events.listen("overlay-visibility", ({ payload }) => {
    synchronized = true;
    latest.clear();
    void visibility(Boolean(payload)).catch(console.warn);
  });
  await events.listen("overlay-restored", ({ payload }) => {
    if (synchronized) return;
    synchronized = true;
    restore(payload as Replay);
    const session = Math.max(...[...latest.values()].map((line) => line.sessionId ?? 0));
    const lines = [...latest.values()]
      .filter((line) => (line.sessionId ?? 0) === session)
      .sort((a, b) => (a.updateId ?? 0) - (b.updateId ?? 0));
    latest.clear();
    for (const line of lines) paintLine(line);
  });
}

export function needsRepair(view: { kind: string; message?: string; repair?: boolean }) {
  return (
    view.repair === true ||
    view.kind === "engineStopped" ||
    (view.kind === "failed" && describeError(view.message).action?.kind === "repair")
  );
}
