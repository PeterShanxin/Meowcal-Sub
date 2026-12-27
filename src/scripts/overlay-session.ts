import { t } from "../i18n";
import { startFailure } from "../ui/repair-next-step";
import type { TauriBridgeApi } from "../ui/contracts";
import type { RecoveryEvent } from "./island-recovery";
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
    recovery?: Exclude<RecoveryEvent["state"], "ready">;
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
  applyRecovery: (event: RecoveryEvent) => void,
) {
  let synchronized = false;
  await events.listen("engine-recovery", ({ payload }) => {
    if (synchronized) applyRecovery(payload as RecoveryEvent);
  });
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
    const snapshot = payload as Replay;
    restore(snapshot);
    const session = Math.max(...[...latest.values()].map((line) => line.sessionId ?? 0));
    const lines = [...latest.values()]
      .filter((line) => (line.sessionId ?? 0) === session)
      .sort((a, b) => (a.updateId ?? 0) - (b.updateId ?? 0));
    latest.clear();
    for (const line of lines) paintLine(line);
    // The snapshot is newer than lines buffered while the page was loading.
    if (snapshot.event === "overlay-session-started" && !snapshot.interrupted) {
      const { sessionId, recovery } = snapshot.payload;
      if (sessionId !== undefined && recovery) applyRecovery({ sessionId, state: recovery });
    }
  });
}

type ExitView = { kind: string; message?: string; repair?: boolean; requestId?: string };

export function needsRepair(view: ExitView) {
  return (
    view.repair === true ||
    view.kind === "engineStopped" ||
    (view.kind === "failed" && startFailure(view.message ?? "").action.kind === "repair")
  );
}

export function exitLabel(view: ExitView) {
  return t(needsRepair(view) ? "overlay.exitAndRepair" : "overlay.home");
}

export async function exitTranslation(bridge: TauriBridgeApi, view: ExitView, returnHome: boolean) {
  const repair = returnHome && needsRepair(view);
  await bridge.invoke("exit_translation", { returnHome, ...(repair ? { openRepair: true } : {}) });
  // Home owns the start intent and the current language. Send only the request it should recover.
  if (returnHome && !repair && view.kind === "failed")
    await bridge.event.emit("start-recovery-requested", view.requestId);
}
