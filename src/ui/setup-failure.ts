import { t } from "../i18n";
import { failedDownload, visibleSupportCode } from "./error-copy";
import { failureText } from "./recognition-packs";

// Each text fits one line of the default Setup window. The buttons under it
// already offer another try and the details.
const copyDetails = "Setup couldn’t finish. Try again or copy the details for help.";
const driveFull = "The installation drive is full. Free up some space, then try again.";
const fileInUse = "Security software may be using a Setup file. Wait a minute, then try again.";
const cannotWrite = "Couldn’t save files. Check your account permissions and security software.";
const engineStart = "The translation engine didn’t start. Try again, or restart this PC.";

const engineDamaged = "The translation engine’s files are damaged. Try again to replace them.";
const sampleFailed = "The first translation test failed. Try again, or copy the details for help.";
const coreStopped = "Setup’s background program stopped. Try again to continue.";
const coreSilent = "Setup stopped responding. Try again to continue.";
const unknownPc = "Couldn’t confirm that this PC can run the engine. Copy the details for help.";
const reinstall = "App files are missing or changed. Reinstall Meowcal Sub.";
const programDamaged = "start.files";
/** Repair needs to change the app's own folder, and something else decides over it. */
export const folderProtected =
  "Can’t change the app’s folder. Run the .exe installer; your settings and model stay.";
export const packageManaged = "Repair Meowcal Sub in Windows Settings.";
export const programRemoved =
  "Security software removed the translation engine. Allow it there, then try again.";

/** Codes whose cause and next step need nothing else from the message. */
const reasons: ReadonlyArray<[RegExp, string]> = [
  [/^TRANSLATION_ACTIVE$/, "Stop translation before installing the engine."],
  [/^ENGINE_FILE_IN_USE$/, fileInUse],
  [
    /^(?:CORE_STORAGE_CREATE|CORE_LOCK_OPEN|CORE_IMPORT_(?:DIR|COPY|REPLACE|PROMOTE)|ENGINE_PREFLIGHT_PATH|ENGINE_CREATE_.+|ENGINE_PARTIAL_(?:OPEN|RESET)|ENGINE_DOWNLOAD_(?:WRITE|FLUSH|FINALIZE)|ENGINE_REPLACE_TARGET|ENGINE_RUNTIME_BUNDLE_WRITE|ENGINE_PROMOTE_.+|ENGINE_REMOVE_STALE_.+|ENGINE_ROLLBACK_RESTORE|ENGINE_STATE_(?:DIR|WRITE|BACKUP|FINALIZE))$/,
    cannotWrite,
  ],
  [
    /^ENGINE_MODEL_INTEGRITY_MISMATCH$/,
    "The downloaded model is damaged. Try again, or switch to another network.",
  ],
  [
    /^(?:ENGINE_RUNTIME_(?:EXECUTABLE_)?INTEGRITY_MISMATCH|ENGINE_RUNTIME_INVALID|ENGINE_EXTRACT_FAILED|CORE_(?:ASSETS|RUNTIME_TREE)_UNVERIFIED)$/,
    engineDamaged,
  ],
  [/^CORE_ASSETS_BUSY$/, "Another Meowcal app is using the engine. Close it or restart this PC."],
  [
    /^(?:CORE_INSTALL_BUSY|ENGINE_RUNTIME_BUSY)$/,
    "The translation engine is busy. Wait a minute, then try again.",
  ],
  [
    // Core reports a start failure that has no code of its own as ENGINE_ERROR.
    /^(?:ENGINE_START_(?:FAILED|TIMEOUT)|ENGINE_ERROR|ENGINE_NOT_READY|ENGINE_PROCESS_LIFETIME_.+|ENGINE_PORT_SELECTION|CORE_START_FAILED|CORE_READY_TIMEOUT)$/,
    engineStart,
  ],
  [/^(?:ENGINE_SAMPLE_TRANSLATION_FAILED|CORE_INFERENCE_FAILED)$/, sampleFailed],
  [/^CORE_(?:STDOUT_EOF|STDOUT_READ|STDIN_WRITE|READER_STOPPED)$/, coreStopped],
  [/^CORE_REQUEST_TIMEOUT$/, coreSilent],
  // The app logs why it could not use the installed Core; Setup sees only NOT_REGISTERED.
  [/^CORE_(?:NOT_REGISTERED|EXECUTABLE_MISSING|RELEASE_\w+)$/, programDamaged],
  [/^CORE_PROGRAM_READ_ONLY$/, folderProtected],
  [/^CORE_PROGRAM_PACKAGED$/, packageManaged],
  [/^CORE_PROGRAM_REMOVED$/, programRemoved],
  [/^CORE_(?:VERSION_MISMATCH|API_MISMATCH|INCOMPATIBLE|HELLO_INVALID)$/, reinstall],
];

/** The PC itself must change before trying again can help. */
export function unsupportedPc(code: string): boolean {
  return /^ENGINE_(?:INCOMPATIBLE|UNSUPPORTED_.+)$/.test(code);
}

/**
 * The code shown beside a setup failure. Core and the app start an error with
 * its code, so any such code is shown, never other parts of the message.
 * `stage` is the code of the step that was running.
 */
export function setupFailureCode(message: string, stage = ""): string {
  if (message === "TRANSLATION_ACTIVE") return message;
  // The earlier source can explain a failure that the last one only reports.
  if (/^(?:CORE_)?ENGINE_DOWNLOAD_/.test(message)) {
    const causes = failedDownload(message)?.causes;
    if (causes?.some(({ code }) => code === "ENGINE_DOWNLOAD_PAGE")) return "ENGINE_DOWNLOAD_PAGE";
  }
  const code = /^(?:CORE_)?((?:CORE|ENGINE|OCR|PACK|HASH)_[A-Z0-9_]{1,60})(?=:|$)/.exec(message);
  return visibleSupportCode(message) ?? code?.[1] ?? (stage || "ENGINE_SETUP_FAILED");
}

function reasonFor(code: string, message = ""): string | undefined {
  // Windows could not load a library beside Core.
  if (code === "CORE_STDOUT_EOF" && /\b0xc0000135\b/i.test(message)) return reinstall;
  return reasons.find(([pattern]) => pattern.test(code))?.[1];
}

/** The app's own files are damaged, so trying again cannot help. */
export function needsReinstall(message: string): boolean {
  return reasonFor(setupFailureCode(message), message) === reinstall;
}

/** Where the user goes when the app cannot repair its own files. */
export type AppFilesLink = "download" | "windowsSettings";

export function appFilesLink(code: string, message?: string | null): AppFilesLink | undefined {
  if (code === "CORE_PROGRAM_PACKAGED") return "windowsSettings";
  return code === "CORE_PROGRAM_READ_ONLY" || needsReinstall(message ?? code)
    ? "download"
    : undefined;
}

/** Windows did not find the program, or its security software refused it. */
export function programGone(message: string): boolean {
  return (
    setupFailureCode(message) === "CORE_START_FAILED" &&
    /\(os error (?:[23]|225|226)\)/.test(message)
  );
}

/** The app's own copy of Core is missing or damaged, and a repair can replace it. */
export function needsProgram(message: string): boolean {
  return programGone(message) || reasonFor(setupFailureCode(message)) === programDamaged;
}

/** Installed engine files are damaged; only another install replaces them. */
export function needsEngineInstall(code: string): boolean {
  return reasonFor(code) === engineDamaged;
}

/** What Setup shows when it cannot load the settings or the language list. */
export function loadFailure(
  message: string,
  repairing: boolean,
): { error: string; supportCode: string } {
  return repairing ||
    needsReinstall(message) ||
    setupFailureCode(message) === "CORE_PROGRAM_PACKAGED"
    ? { error: message, supportCode: setupFailureCode(message) }
    : {
        error: "Couldn’t load settings. Check the app connection and try again.",
        supportCode: "",
      };
}

/** Setup's list marks the item that failed, so the text names only the sources. */
function downloadText(code: string, message: string): string | undefined {
  if (!/^ENGINE_DOWNLOAD_(?:REQUEST|HTTP|STREAM|RANGE|INCOMPLETE|PAGE)$/.test(code)) return;
  if (code === "ENGINE_DOWNLOAD_PAGE")
    return t("This network may need you to sign in. Do that in a browser, then try again.");
  const failed = failedDownload(message);
  if (!failed) return t("Download failed. Check your connection.");
  const host = failed.host.replaceAll("www.", "");
  return failed.causes.every((cause) => cause.code === "ENGINE_DOWNLOAD_HTTP")
    ? t("{host} sent no file. Try later, or on another network.", { host })
    : t("Can’t download from {host}. Check your network.", { host });
}

function diskText(message: string): string {
  const size = /at least (\d+(?:\.\d+)?) GB/.exec(message)?.[1];
  if (size)
    return t("Setup needs at least {size} GB of free space. Free some up, then try again.", {
      size: Number(size),
    });
  // Windows can also fail to report the free space; that is not a full drive.
  return t(/drive is full/.test(message) ? driveFull : copyDetails);
}

function requirementText(message: string): string {
  const build = /Windows build (\d+) or newer/.exec(message)?.[1];
  if (build)
    return t("The engine needs Windows build {build} or later. Update Windows first.", { build });
  const memory = /at least (\d+) GB RAM/.exec(message)?.[1];
  if (memory)
    return t("This PC doesn’t have enough memory. Meowcal Sub needs at least {size} GB.", {
      size: memory,
    });
  return /network storage/.test(message)
    ? t("Can’t install on a network drive. Use a Windows account stored on this PC.")
    : t(unknownPc);
}

/** The cause Windows gave for a file operation that failed. */
function fileText(code: string, message: string): string | undefined {
  const reads = /^(?:ENGINE_EXTRACT_FAILED|HASH_(?:OPEN|READ|METADATA))$/.test(code);
  if (!reads && reasonFor(code) !== cannotWrite) return;
  const error = /\(os error (\d+)\)/.exec(message)?.[1];
  if (error === "112" || error === "39") return t(driveFull);
  if (error === "32" || error === "33") return t(fileInUse);
  if (error === "5") return t(cannotWrite);
}

/** What stopped Setup and what to do next, in the interface language. */
export function setupFailureText(code: string, message: string, stage = ""): string {
  if (/^(?:OCR|PACK)_/.test(code)) return failureText(code);
  if (code === "ENGINE_DISK_SPACE") return diskText(message);
  if (unsupportedPc(code)) return requirementText(message);
  if (programGone(message)) return t(programDamaged);
  return (
    downloadText(code, message) ??
    fileText(code, message) ??
    t(reasonFor(code, message) ?? reasonFor(stage) ?? copyDetails)
  );
}

/** What failed and how to fix it, or undefined when only the failed step is known. */
export function failureCause(code: string, message: string): string | undefined {
  const text = setupFailureText(code, message);
  const stepOnly = [
    copyDetails,
    engineStart,
    sampleFailed,
    coreStopped,
    coreSilent,
    unknownPc,
    "Couldn’t finish this action. Try again.",
  ];
  return stepOnly.some((step) => t(step) === text) ? undefined : text;
}
