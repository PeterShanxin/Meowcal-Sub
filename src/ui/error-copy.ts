import { t, messages, getLocale } from "../i18n";
export type MessageAction = "selectRegion" | "repair" | "reinstallReader";

export interface MessagePresentation {
  text: string;
  action: { kind: MessageAction; label: string } | null;
}

// Failures the user can fix from the main window, matched on the wording the
// backend and controller actually produce. Anything else is shown as reported:
// rewording a message nobody has classified would guess at its cause.
const knownErrors: ReadonlyArray<[RegExp, MessagePresentation]> = [
  [
    /Text recognition is not responding/i,
    {
      text: "Text recognition is not responding.",
      action: { kind: "repair", label: "Check & Repair" },
    },
  ],
  [
    /no capture region set/i,
    {
      text: "Select the subtitle area before starting.",
      action: { kind: "selectRegion", label: "Select area" },
    },
  ],
  [
    /translation engine is not ready|CORE_ASSETS_UNVERIFIED|CORE_RUNTIME_TREE_UNVERIFIED|CORE_INFERENCE_FAILED/i,
    {
      text: "The translation engine isn’t ready. Repair it to continue.",
      action: { kind: "repair", label: "Repair" },
    },
  ],
];

// Capture keeps running after these; they explain why subtitles may be missed.
const knownCaptureWarnings: ReadonlyArray<[RegExp, string]> = [
  [/GDI fallback/i, "Compatibility capture · Protected video may not be read"],
  [/OCR language .* is not installed/i, "Recognition language missing · Using Windows default"],
];

export function describeCaptureWarning(message: string): string {
  return localizeError(
    knownCaptureWarnings.find(([pattern]) => pattern.test(message))?.[1] ?? message,
  );
}

const visibleCodes = new Set([
  "CAPTURE_FAILED",
  "DISPLAY_CHANGED",
  "OCR_FAILED",
  "OCR_INIT_FAILED",
  "OCR_UNAVAILABLE",
  "OCR_PACK_DAMAGED",
  "OCR_PACK_CLASS_MISMATCH",
  "OCR_PACK_STORAGE",
  "PACK_OPERATION_BUSY",
  "CORE_INSTALL_TIMEOUT",
  "CORE_REQUEST_TIMEOUT",
  "CORE_READY_TIMEOUT",
  "CORE_START_FAILED",
  "CORE_STDOUT_EOF",
  "CORE_EXECUTABLE_MISSING",
  "CORE_ASSETS_UNVERIFIED",
  "CORE_RUNTIME_TREE_UNVERIFIED",
  "CORE_INFERENCE_FAILED",
  "CORE_INSTALL_PATHS_MISSING",
  "CORE_ASSETS_BUSY",
  "ENGINE_ARTIFACT_INTEGRITY",
  "ENGINE_MODEL_INTEGRITY_MISMATCH",
  "ENGINE_DOWNLOAD_REQUEST",
  "ENGINE_DOWNLOAD_HTTP",
  "ENGINE_DOWNLOAD_PAGE",
  "ENGINE_DOWNLOAD_STREAM",
  "ENGINE_DOWNLOAD_RANGE",
  "ENGINE_DOWNLOAD_INCOMPLETE",
  "ENGINE_DOWNLOAD_CLIENT",
  "ENGINE_DOWNLOAD_WRITE",
  "ENGINE_DOWNLOAD_FLUSH",
  "ENGINE_DOWNLOAD_FINALIZE",
  "ENGINE_PARTIAL_OPEN",
  "ENGINE_PARTIAL_RESET",
  "ENGINE_REPLACE_TARGET",
  "ENGINE_NOT_READY",
  "ENGINE_FILE_IN_USE",
  "ENGINE_START_FAILED",
  "ENGINE_START_TIMEOUT",
  "ENGINE_DISK_SPACE",
  "ENGINE_SAMPLE_TRANSLATION_FAILED",
  "SETTINGS_UNAVAILABLE",
]);

/** Show only stable reason codes, not paths, response bodies or translated prose. */
export function visibleSupportCode(error: unknown): string | undefined {
  if (typeof error === "object" && error && "code" in error && typeof error.code === "string") {
    if (visibleCodes.has(error.code)) return error.code;
  }
  const parts = /^([A-Z][A-Z0-9_]+)(?::\s*([A-Z][A-Z0-9_]+)(?=:|$)|:|$)/.exec(
    errorMessage(error).trim(),
  );
  if (!parts) return;
  const [, outer, inner] = parts;
  if (outer === "CORE_INSTALL_FAILED" && inner && visibleCodes.has(inner)) return inner;
  if (visibleCodes.has(outer)) return outer;
  // Core transport can prefix a domain code that already names its subsystem.
  if (outer.startsWith("CORE_") && visibleCodes.has(outer.slice(5))) return outer.slice(5);
}

const downloadItems: Record<string, string> = {
  Model: "the translation model",
  Runtime: "the translation engine",
  "Recognition pack": "the reader",
};

export interface FailedDownload {
  /** One entry for each failed source, the last failure first. */
  causes: ReadonlyArray<{ code: string; detail: string }>;
  /** The configured hosts, once each, in words. */
  host: string;
  /** What was being downloaded, or undefined for the optional acceleration files. */
  item?: string;
}

/**
 * Reads Core's "CODE: <Kind> from <host>: <cause>" entries, joined with "; "
 * when more than one source failed. A source that sent a damaged file failed too.
 * A redirect host is not the user's source.
 */
export function failedDownload(message: string): FailedDownload | undefined {
  const entries = [
    ...message.matchAll(
      /\b(ENGINE_DOWNLOAD_(?:REQUEST|HTTP|STREAM|RANGE|INCOMPLETE|PAGE)|ENGINE_MODEL_INTEGRITY_MISMATCH|OCR_PACK_DAMAGED): (Model|Runtime|Acceleration|Recognition pack) from ([a-z0-9.-]{1,253})(?: \(redirected to [^)]*\))?: ?([^;]*)/g,
    ),
  ];
  if (!entries.length) return;
  const hosts = [...new Set(entries.map((entry) => entry[3]))];
  const item = downloadItems[entries[0][2]];
  return {
    causes: entries.map(([, code, , , detail]) => ({ code, detail })),
    host: hosts.reduce((first, second) => t("{first} and {second}", { first, second })),
    item: item && t(item),
  };
}

export function downloadFailure(message: string): string | undefined {
  const failed = failedDownload(message);
  if (!failed) return;
  const { host, item } = failed;
  return item
    ? t("Couldn’t download {item} from {host}. Check your connection and try again.", {
        item,
        host,
      })
    : t("Couldn’t download the optional acceleration files from {host}. Try again later.", {
        host,
      });
}

export function describeError(
  error: unknown,
  captureFault?: { message: string; code: string },
): MessagePresentation {
  if (
    error === messages["selector.displayChanged"].en ||
    (captureFault?.code === "DISPLAY_CHANGED" && captureFault.message === error)
  )
    return { text: t("selector.displayChanged"), action: null };
  const code =
    typeof error === "object" &&
    error &&
    "code" in error &&
    error.code === "OCR_UNAVAILABLE" &&
    "detail" in error
      ? error.detail
      : errorMessage(error);
  const readerMessages: Record<string, string> = {
    readerUnavailable: "The selected reader cannot read this source language.",
    packMissing: "Install the subtitle reader",
    packCorrupt: "The reader files failed verification. Download the reader again.",
    initFailed: "The subtitle reader could not start.",
    windowsLanguageMissing: "Windows needs this language to read the original subtitles.",
  };
  if (typeof code === "string" && Object.hasOwn(readerMessages, code))
    return {
      text: t(readerMessages[code]),
      // Core's pack install verifies the files and replaces a damaged copy.
      action:
        code === "packCorrupt"
          ? { kind: "reinstallReader", label: t("Download reader again") }
          : null,
    };
  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    Object.hasOwn(messages, error.code)
  )
    return {
      text: t(error.code),
      action:
        error.code === "OCR_UNAVAILABLE" ? { kind: "repair", label: t("Check & Repair") } : null,
    };
  const message = errorMessage(error);
  const download = downloadFailure(message);
  if (download) return { text: download, action: null };
  if (message.startsWith("Text recognition could not start:"))
    return {
      text: t("Text recognition could not start. Technical details: {details}", {
        details: message
          .slice("Text recognition could not start:".length)
          .trim()
          .replace(/\. Try the Compatibility profile in Settings\.$/, ""),
      }),
      action: { kind: "repair", label: t("Check & Repair") },
    };
  const known = knownErrors.find(([pattern]) => pattern.test(message));
  return known
    ? {
        text: t(known[1].text),
        action: known[1].action ? { ...known[1].action, label: t(known[1].action.label) } : null,
      }
    : { text: localizeError(message), action: null };
}

function localizeError(message: string): string {
  if (messages[message]) return t(message);
  if (getLocale() === "en" || Object.values(messages).some((value) => value["zh-CN"] === message))
    return message;
  return `${t("Something went wrong. Try again. Technical details:")} ${message}`;
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
