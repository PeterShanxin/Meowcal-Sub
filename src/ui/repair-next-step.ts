import { t } from "../i18n";
import { describeError, downloadFailure, type MessageAction } from "./error-copy";
import {
  failureCause,
  folderProtected,
  needsEngineInstall,
  needsProgram,
  needsReinstall,
  packageManaged,
  programRemoved,
  setupFailureCode,
} from "./setup-failure";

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
  /** Where the user goes when the app cannot repair itself. */
  open?: "download" | "windowsSettings";
}

export interface RepairContext {
  /** This check was allowed to download. */
  downloading?: boolean;
  /** The check found files that it can download when the user agrees. */
  needsDownload?: boolean;
}

/** Windows did not find the program, or its security software refused it. */
function programGone(detail: string, code: string): boolean {
  return code === "CORE_START_FAILED" && /\(os error (?:[23]|225|226)\)/.test(detail);
}

/** A repair replaces the program itself, but not the libraries that it loads. */
function appFileGone(detail: string, code: string): boolean {
  if (needsReinstall(detail) || needsProgram(detail)) return true;
  return code === "CORE_STDOUT_EOF" && /0xc0000135/i.test(detail);
}

function stepFor({ detail = "", optional }: RepairFailure, context: RepairContext): RepairStep {
  const code = setupFailureCode(detail, "APP_ERROR");
  if (code === "CORE_PROGRAM_READ_ONLY")
    return { code, text: t(folderProtected), retry: "never", open: "download" };
  if (code === "CORE_PROGRAM_PACKAGED")
    return { code, text: t(packageManaged), retry: "never", open: "windowsSettings" };
  if (appFileGone(detail, code))
    return { code, text: t(reinstall), retry: "never", open: "download" };
  // The check has just put the program back or found it intact.
  if (programGone(detail, code)) return { code, text: t(programRemoved), retry: "check" };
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

const labels: Record<MessageAction, string> = {
  repair: "Check & Repair",
  selectRegion: "Select area",
  chooseLanguage: "start.choose",
  retryStart: "Try again",
  reinstallReader: "start.download",
  installLanguage: "Install recognition language",
};

function failure(text: string, kind: MessageAction, label = labels[kind]) {
  return { text: t(text), action: { kind, label: t(label) } };
}

/** Only fixed copy reaches either window. Native details can include paths and screen text. */
export function startFailure(message: string) {
  switch (message) {
    case "Capture, translation, and native windows require the Windows app.":
    case "Screen capture requires Windows APIs. Not available in browser mode.":
      return failure(
        "Capture, translation, and native windows require the Windows app.",
        "retryStart",
      );
    case "INVALID_LANGUAGE_PAIR":
      return failure(message, "chooseLanguage");
    case "readerUnavailable":
      return failure(describeError(message).text, "chooseLanguage");
    case "windowsLanguageMissing":
      return failure(describeError(message).text, "installLanguage");
    case "initFailed":
      return failure(describeError(message).text, "repair");
    case "packMissing":
      return failure(describeError(message).text, "reinstallReader");
    case "packCorrupt":
      return failure(describeError(message).text, "reinstallReader", "Download reader again");
    case "Translation has started. Stop translation and retry the language change.":
    case "Translation is already running":
    case "Stop translation before selecting another area.":
    case "TRANSLATION_ACTIVE":
      return failure("start.running", "retryStart");
    case "CORE_LANGUAGE_CATALOG_INVALID":
    case "CORE_CORE_LANGUAGE_CATALOG_INVALID":
      return failure("start.catalog", "repair");
  }
  if (
    /^(The display changed|This selection has expired|Select a subtitle area|The subtitle area|No capture region|Invalid display bounds|Invalid screen dimensions|Cannot identify the display|The display has no device identity|DISPLAY_UNAVAILABLE)/i.test(
      message,
    )
  )
    return failure("start.area", "selectRegion");
  if (
    /^(Area selection|Invalid selection|Confirmation requires a DPI scale factor|An area selection|The area selection|Selector window|SHORTCUT_UNAVAILABLE)/.test(
      message,
    )
  )
    return failure("start.select", "selectRegion");
  if (/^(Capture is still stopping|Capture task monitor)/.test(message))
    return failure("start.stopping", "retryStart");
  if (
    /^(Overlay window|Failed to .*overlay|Failed to emit visibility|Failed to get window handle|Window handle|SetWindowPos|SetPropW|Could not .*overlay)/.test(
      message,
    )
  )
    return failure("start.overlay", "retryStart");
  if (
    /^(Application startup|Application settings|SETTINGS_UNAVAILABLE|Couldn’t load settings)/.test(
      message,
    )
  )
    return failure("Couldn’t load settings. Check the app connection and try again.", "retryStart");
  if (
    /^(SETTINGS_NOT_SAVED|Failed to spawn save_config task|Failed to run language save)/.test(
      message,
    )
  )
    return failure("start.settings", "retryStart");
  const code = setupFailureCode(message, "UNKNOWN");
  if (needsReinstall(message)) return failure(reinstall, "repair");
  if (
    needsProgram(message) ||
    programGone(message, code) ||
    needsEngineInstall(code) ||
    /^(CORE_INSTALL_PATHS_MISSING|ENGINE_(ARTIFACT_INTEGRITY|MODEL_INTEGRITY_MISMATCH))$/.test(code)
  )
    return failure("start.files", "repair");
  if (/^(CORE_READY_TIMEOUT|ENGINE_START_TIMEOUT)$/.test(code))
    return failure("start.timeout", "repair");
  if (
    /^(CORE_INSTALL_BUSY|CORE_INFERENCE_RECOVERING|ENGINE_RUNTIME_BUSY)$/.test(code) ||
    message === "Engine status changed. Try again."
  )
    return failure("start.busy", "retryStart");
  if (/^(CORE_ASSETS_BUSY|ENGINE_FILE_IN_USE)$/.test(code))
    return failure(failureCause(code, message) ?? "start.busy", "retryStart");
  if (
    /^(CORE_(STORAGE_|LOCK_|IMPORT_|ARCHIVE_|VERIFY_|RUNTIME_TREE_|SHARE_|STAGING_)|ENGINE_(CREATE_|PROMOTE_|STATE_|ROLLBACK_|REMOVE_STALE_|RUNTIME_BUNDLE_|PREFLIGHT_|DISK_SPACE)|HASH_)/.test(
      code,
    )
  )
    return failure("start.storage", "repair");
  if (
    /^CORE_(PROCESS_|READER_|STD(IN|OUT|ERR)_|PROTOCOL_|REQUEST_|RESPONSE_|WATCHDOG_|TASK_FAILED|RESULT_INVALID|CONFIG_LOCK_|KILL_LOCK_|READINESS_LOCK_)/.test(
      code,
    )
  )
    return failure("start.connection", "retryStart");
  if (
    /^(ENGINE_(START_FAILED|ERROR|NOT_READY|RUNTIME_STATUS|RUNTIME_LOCK_POISONED|PROCESS_LIFETIME_.+|PORT_SELECTION|SAMPLE_TRANSLATION_FAILED)|CORE_(START_FAILED|INFERENCE_FAILED|NOT_RUNNING))$/.test(
      code,
    ) ||
    /translation engine is not ready/i.test(message)
  )
    return failure("start.engine", "repair");
  return failure("start.failed", "retryStart");
}
