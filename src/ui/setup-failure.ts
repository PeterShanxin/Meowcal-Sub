import { t } from "../i18n";
import { downloadFailure, failedDownload, visibleSupportCode } from "./error-copy";
import { failureText } from "./recognition-packs";

const copyDetails = "Setup couldn’t finish. Try again or copy the details for help.";
const driveFull = "The installation drive is full. Free up some space, then try again.";
const fileInUse =
  "Another program, usually security software, is using a file that Setup needs. Wait a minute, then try again.";
const cannotWrite =
  "Setup couldn’t save files on this PC. Check your Windows account’s permissions and whether security software is blocking Meowcal Sub, then try again.";
const engineStart =
  "The translation engine could not start. Try again. If it still fails, restart this PC or copy the details for help.";

const engineDamaged = "The translation engine’s files are damaged. Try again to replace them.";
const reinstall =
  "Some Meowcal Sub files are missing or changed. Reinstall the app, then open Setup again.";

/** Codes whose cause and next step need nothing else from the message. */
const reasons: ReadonlyArray<[RegExp, string]> = [
  [/^ENGINE_FILE_IN_USE$/, fileInUse],
  [
    /^(?:CORE_STORAGE_CREATE|CORE_LOCK_OPEN|CORE_IMPORT_(?:DIR|COPY|REPLACE|PROMOTE)|ENGINE_PREFLIGHT_PATH|ENGINE_CREATE_.+|ENGINE_PARTIAL_(?:OPEN|RESET)|ENGINE_DOWNLOAD_(?:WRITE|FLUSH|FINALIZE)|ENGINE_REPLACE_TARGET|ENGINE_RUNTIME_BUNDLE_WRITE|ENGINE_PROMOTE_.+|ENGINE_REMOVE_STALE_.+|ENGINE_ROLLBACK_RESTORE|ENGINE_STATE_(?:DIR|WRITE|BACKUP|FINALIZE))$/,
    cannotWrite,
  ],
  [
    /^ENGINE_MODEL_INTEGRITY_MISMATCH$/,
    "The downloaded translation model is damaged. Try again, or switch to another network.",
  ],
  [
    /^(?:ENGINE_RUNTIME_(?:EXECUTABLE_)?INTEGRITY_MISMATCH|ENGINE_RUNTIME_INVALID|ENGINE_EXTRACT_FAILED|CORE_(?:ASSETS|RUNTIME_TREE)_UNVERIFIED)$/,
    engineDamaged,
  ],
  [
    /^CORE_ASSETS_BUSY$/,
    "Another Meowcal app is using the translation engine’s files. Close it, then try again. If that doesn’t help, restart this PC.",
  ],
  [
    /^(?:CORE_INSTALL_BUSY|ENGINE_RUNTIME_BUSY)$/,
    "The translation engine is busy with another task. Wait a minute, then try again.",
  ],
  [
    // Core reports a start failure that has no code of its own as ENGINE_ERROR.
    /^(?:ENGINE_START_(?:FAILED|TIMEOUT)|ENGINE_ERROR|ENGINE_NOT_READY|ENGINE_PROCESS_LIFETIME_.+|ENGINE_PORT_SELECTION|CORE_START_FAILED|CORE_READY_TIMEOUT)$/,
    engineStart,
  ],
  [
    /^(?:ENGINE_SAMPLE_TRANSLATION_FAILED|CORE_INFERENCE_FAILED)$/,
    "The first translation test failed. Try again, or copy the details for help.",
  ],
  [
    /^CORE_(?:STDOUT_EOF|STDOUT_READ|STDIN_WRITE|READER_STOPPED)$/,
    "Setup’s background program stopped. Try again to continue where it left off, or copy the details for help.",
  ],
  [
    /^CORE_REQUEST_TIMEOUT$/,
    "Setup stopped responding. Try again to continue where it left off, or copy the details for help.",
  ],
  // The app logs why it could not use the installed Core; Setup sees only NOT_REGISTERED.
  [/^CORE_(?:NOT_REGISTERED|VERSION_MISMATCH|API_MISMATCH|INCOMPATIBLE|HELLO_INVALID)$/, reinstall],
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
  // The earlier source can explain a failure that the last one only reports.
  if (/^(?:CORE_)?ENGINE_DOWNLOAD_/.test(message)) {
    const causes = failedDownload(message)?.causes;
    if (causes?.some(({ code }) => code === "ENGINE_DOWNLOAD_PAGE")) return "ENGINE_DOWNLOAD_PAGE";
  }
  const code = /^(?:CORE_)?((?:CORE|ENGINE|OCR|PACK|HASH)_[A-Z0-9_]{1,60})(?=:|$)/.exec(message);
  return visibleSupportCode(message) ?? code?.[1] ?? (stage || "ENGINE_SETUP_FAILED");
}

function reasonFor(code: string): string | undefined {
  return reasons.find(([pattern]) => pattern.test(code))?.[1];
}

/** The app's own files are damaged, so trying again cannot help. */
export function needsReinstall(message: string): boolean {
  return reasonFor(setupFailureCode(message)) === reinstall;
}

/** Installed engine files are damaged; only another install replaces them. */
export function needsEngineInstall(code: string): boolean {
  return reasonFor(code) === engineDamaged;
}

/** What Setup shows when it cannot load the settings or the language list. */
export function loadFailure(message: string): { error: string; supportCode: string } {
  return needsReinstall(message)
    ? { error: message, supportCode: setupFailureCode(message) }
    : {
        error: "Couldn’t load settings. Check the app connection and try again.",
        supportCode: "",
      };
}

function downloadText(code: string, message: string): string | undefined {
  if (!/^ENGINE_DOWNLOAD_(?:REQUEST|HTTP|STREAM|RANGE|INCOMPLETE|PAGE)$/.test(code)) return;
  const failed = failedDownload(message);
  if (!failed) return t("Download failed. Check your connection.");
  const { causes, host, item } = failed;
  if (item && code === "ENGINE_DOWNLOAD_PAGE")
    return t(
      "Couldn’t download {item} from {host}. This network may need you to sign in. Open any website in your browser, sign in, then try again.",
      { item, host },
    );
  const statuses = causes.map((cause) =>
    cause.code === "ENGINE_DOWNLOAD_HTTP" ? /^\d{3}\b/.exec(cause.detail)?.[0] : undefined,
  );
  if (item && statuses.every(Boolean))
    return t(
      "{host} couldn’t provide {item} (HTTP {status}). Try again later, or switch to another network.",
      { host, item, status: [...new Set(statuses)].join("/") },
    );
  return downloadFailure(message);
}

function diskText(message: string): string {
  const size = /at least (\d+(?:\.\d+)?) GB/.exec(message)?.[1];
  if (size)
    return t(
      "Setup needs at least {size} GB of free disk space. Free up some space, then try again.",
      {
        size: Number(size),
      },
    );
  // Windows can also fail to report the free space; that is not a full drive.
  return t(/drive is full/.test(message) ? driveFull : copyDetails);
}

function requirementText(message: string): string {
  const build = /Windows build (\d+) or newer/.exec(message)?.[1];
  if (build)
    return t(
      "The translation engine needs Windows build {build} or later. Update Windows, then try again.",
      { build },
    );
  const memory = /at least (\d+) GB RAM/.exec(message)?.[1];
  if (memory)
    return t(
      "This PC doesn’t have enough memory. Use Meowcal Sub on a PC with at least {size} GB.",
      { size: memory },
    );
  return /network storage/.test(message)
    ? t(
        "The translation engine can’t be installed on a network drive. Use a Windows account that keeps its files on this PC.",
      )
    : t(
        "Setup couldn’t confirm that this PC can run the translation engine. Copy the details for help.",
      );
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
  return (
    downloadText(code, message) ??
    fileText(code, message) ??
    t(reasonFor(code) ?? reasonFor(stage) ?? copyDetails)
  );
}
