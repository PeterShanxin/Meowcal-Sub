import { t } from "../i18n";
import { downloadFailure } from "./error-copy";
import { failureCause, needsReinstall, setupFailureCode } from "./setup-failure";

const reinstall = "App files are missing or changed. Reinstall Meowcal Sub.";
const readerCannotRead =
  "The selected reader cannot read this language. In Settings > Engine, set Profile to Automatic.";
const restart = "Restart this PC and check again. If it still fails, report the problem.";

/** What the user does next after a check that could not repair everything. */
export interface RepairStep {
  text: string;
  /** What a report about this failure carries. */
  code: string;
  /** Another try can help only after a new installation of the app. */
  retry: "check" | "download" | "never";
}

function known(detail: string, code: string): Omit<RepairStep, "code"> | undefined {
  if (needsReinstall(detail) || /^CORE_(?:EXECUTABLE_MISSING|RELEASE_\w+)$/.test(code))
    return { text: t(reinstall), retry: "never" };
  if (detail === "readerUnavailable") return { text: t(readerCannotRead), retry: "check" };
  const text = downloadFailure(detail) ?? failureCause(code, detail);
  if (!text) return;
  return { text, retry: /DOWNLOAD|INTEGRITY_MISMATCH|OCR_PACK/.test(code) ? "download" : "check" };
}

/**
 * The step for the first failure that has a known cause, because the others
 * often follow from it. A missing app file comes before every other cause.
 * Without a known cause, a restart is the step.
 */
export function repairStep(details: readonly string[]): RepairStep {
  const steps = details.map((detail) => {
    const code = setupFailureCode(detail, "APP_ERROR");
    return { code, ...known(detail, code) };
  });
  const step = steps.find(({ retry }) => retry === "never") ?? steps.find(({ text }) => text);
  const { code = "APP_ERROR", text = t(restart), retry = "check" } = step ?? steps[0] ?? {};
  return { code, text, retry };
}
