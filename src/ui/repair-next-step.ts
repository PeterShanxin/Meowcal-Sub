import { t } from "../i18n";
import { describeError, downloadFailure } from "./error-copy";
import { failureCause, needsReinstall, setupFailureCode } from "./setup-failure";

const reinstall = "App files are missing or changed. Reinstall Meowcal Sub.";
const otherApp = "Another Meowcal app is using the engine. Close it or restart this PC.";
const restart = "Restart this PC and check again. If it still fails, report the problem.";
const downloadFailed = "Download failed. Check your connection and try again.";
const filesNeeded = "Some files must be downloaded again. Choose Download needed files.";
const optionalFailed = "Translation works without acceleration. You can repair it later.";

const readers: Record<string, string> = {
  readerUnavailable:
    "The selected reader cannot read this language. In Settings > Engine, set Profile to Automatic.",
  packMissing:
    "This language needs its reader. Install it in Settings > Engine > Recognition languages.",
};

/** One part that the check could not repair. */
export interface RepairFailure {
  detail?: string;
  /** Translation works without this part. */
  optional?: boolean;
}

/** What the user does next after a check that could not repair everything. */
export interface RepairStep {
  text: string;
  /** What a report about this failure carries. */
  code: string;
  /** Another try can help only after a new installation of the app. */
  retry: "check" | "download" | "never";
}

export interface RepairContext {
  /** This check was allowed to download. */
  downloading?: boolean;
  /** The check found files that it can download when the user agrees. */
  needsDownload?: boolean;
}

function appFileGone(detail: string, code: string): boolean {
  if (needsReinstall(detail) || /^CORE_(?:EXECUTABLE_MISSING|RELEASE_\w+)$/.test(code)) return true;
  // Windows did not find the program, for example because an antivirus removed it.
  return code === "CORE_START_FAILED" && /\(os error [23]\)/.test(detail);
}

function stepFor({ detail = "", optional }: RepairFailure, context: RepairContext): RepairStep {
  const code = setupFailureCode(detail, "APP_ERROR");
  if (appFileGone(detail, code)) return { code, text: t(reinstall), retry: "never" };
  if (Object.hasOwn(readers, detail)) return { code, text: t(readers[detail]), retry: "check" };
  // This app has already released its own readers.
  if (code === "OCR_PACK_IN_USE") return { code, text: t(otherApp), retry: "check" };
  const cause =
    (optional ? downloadFailure(detail) : undefined) ??
    failureCause(code, detail) ??
    downloadFailure(detail);
  if (cause) {
    const download = /DOWNLOAD|INTEGRITY_MISMATCH|OCR_PACK/.test(code);
    return { code, text: cause, retry: download ? "download" : "check" };
  }
  if (context.needsDownload) return { code, text: t(filesNeeded), retry: "check" };
  if (detail === "packCorrupt") return { code, text: describeError(detail).text, retry: "check" };
  if (optional) return { code, text: t(optionalFailed), retry: "check" };
  if (context.downloading && (!detail || code === "CORE_REQUEST_TIMEOUT"))
    return { code, text: t(downloadFailed), retry: "download" };
  return { code, text: t(restart), retry: "check" };
}

/**
 * The step for the first failure, so the caller lists the parts that translation
 * needs first. A missing app file comes before every other cause, because
 * nothing else can be repaired without it.
 */
export function repairStep(
  failures: readonly RepairFailure[],
  context: RepairContext = {},
): RepairStep {
  const steps = failures.map((failure) => stepFor(failure, context));
  return steps.find(({ retry }) => retry === "never") ?? steps[0] ?? stepFor({}, context);
}
