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

export function downloadFailure(message: string): string | undefined {
  const match =
    /\bENGINE_DOWNLOAD_(?:REQUEST|HTTP|STREAM|RANGE|INCOMPLETE): (Model|Runtime|Acceleration|Recognition pack) from ([a-z0-9.-]{1,253}):/i.exec(
      message,
    );
  if (!match) return;
  const host = match[2];
  switch (match[1]) {
    case "Model":
      return t(
        "Couldn’t download the translation model from {host}. Check your connection and try again.",
        { host },
      );
    case "Runtime":
      return t(
        "Couldn’t download the translation engine from {host}. Check your connection and try again.",
        { host },
      );
    case "Acceleration":
      return t("Couldn’t download the optional acceleration files from {host}. Try again later.", {
        host,
      });
    case "Recognition pack":
      return t("Couldn’t download the reader from {host}. Check your connection and try again.", {
        host,
      });
  }
}

export function describeError(error: unknown): MessagePresentation {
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
