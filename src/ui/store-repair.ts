import type { UiSnapshot } from "./contracts";
import { errorMessage } from "./error-copy";
import { needsProgram, needsReinstall, setupFailureCode } from "./setup-failure";

export function isStore(identifier?: string | null) {
  return identifier === "com.meowcal.sub.store" || identifier === "com.meowcal.sub.store.dev";
}

export function appProgramFailure(message: string) {
  return (
    needsProgram(message) ||
    needsReinstall(message) ||
    setupFailureCode(message) === "CORE_PROGRAM_PACKAGED"
  );
}

/** Windows owns the packaged program, but the app still repairs downloaded models. */
export function windowsRepair(message: string, store = false) {
  return store ? appProgramFailure(message) : setupFailureCode(message) === "CORE_PROGRAM_PACKAGED";
}

export function engineNeedsWindows({ engine, storeManaged }: UiSnapshot) {
  return (
    windowsRepair(engine?.supportCode ?? "", storeManaged) ||
    (!!engine?.message && windowsRepair(engine.message, storeManaged))
  );
}

export async function setupMessage(error: unknown) {
  const message = errorMessage(error);
  if (!appProgramFailure(message) || windowsRepair(message)) return message;
  const identifier = await window.TauriBridge.appIdentifier?.().catch(() => null);
  return isStore(identifier) ? `CORE_PROGRAM_PACKAGED: ${message}` : message;
}
