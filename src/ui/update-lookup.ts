import {
  STORE_UPDATE,
  UPDATE_SOURCE_TIMEOUT_MS,
  type CheckedUpdate,
  type UpdateCheckDiagnostic,
} from "./update-state";

export function updateLookup(
  storeManaged: boolean,
  portable: boolean,
): (() => Promise<CheckedUpdate | null>) | null {
  const updates = window.TauriBridge.updates;
  return storeManaged
    ? async () =>
        (await window.TauriBridge.invoke<boolean>("check_store_update")) === true
          ? STORE_UPDATE
          : null
    : portable
      ? async () => {
          const portableVersion = await window.TauriBridge.invoke<string | null>(
            "check_portable_update",
          );
          return portableVersion ? { portableVersion } : null;
        }
      : updates
        ? () => updates.check({ timeout: UPDATE_SOURCE_TIMEOUT_MS })
        : null;
}

export function recordCheck(
  attempt: Pick<UpdateCheckDiagnostic, "requestId" | "source" | "intent" | "startedAtMs"> & {
    startedAt: number;
  },
  phase: UpdateCheckDiagnostic["phase"],
  outcome: Pick<UpdateCheckDiagnostic, "result" | "errorKind"> = {},
): void {
  const event: UpdateCheckDiagnostic = {
    requestId: attempt.requestId,
    source: attempt.source,
    intent: attempt.intent,
    phase,
    startedAtMs: attempt.startedAtMs,
    elapsedMs: Math.max(0, Math.round(performance.now() - attempt.startedAt)),
    ...outcome,
  };
  void window.TauriBridge.invoke("record_update_check", { event }).catch(() => {
    console.warn("[Meowcal] update diagnostics unavailable");
  });
}
