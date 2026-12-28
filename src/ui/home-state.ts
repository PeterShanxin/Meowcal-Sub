import { t } from "../i18n";
import type { HomePresentation, UiSnapshot } from "./contracts";
import { describeCaptureWarning } from "./error-copy";
import { homeGreeting } from "./home-greeting";
import { resolveLanguage, sameLanguage } from "./languages";
import { describeInstall, forSettings, packLabel } from "./recognition";
import { pendingSettingsRecovery } from "./settings-recovery-state";
import { engineNeedsWindows } from "./store-repair";
import { formatBytes } from "./setup-plan";
import { packageManaged } from "./setup-failure";
import { noticeText } from "./setup-progress";

const repairPhases = new Set(["error", "noModels", "nomodels", "damaged", "invalid"]);
const missingPhases = new Set(["notInstalled", "notinstalled"]);
const preparingPhases = new Set(["preparing", "busy"]);
const readyPhases = new Set(["ready", "notRunning", "notrunning"]);
/** Browser mode only: its HTTP backend did not answer. Core never reports it. */
export const backendUnavailablePhase = "backendUnavailable";

/**
 * The language pair and subtitle area feed the session, so they cannot change
 * while one is starting, running, or stopping.
 */
export function isSessionLocked(snapshot: UiSnapshot): boolean {
  return (
    snapshot.running ||
    snapshot.busy === "selecting" ||
    snapshot.busy === "warming" ||
    snapshot.busy === "starting" ||
    snapshot.busy === "stopping"
  );
}

/** How to get the first translated line. Setup ends with it, and Home says it until an area is chosen. */
export function firstSessionText(findSubtitles: boolean): string {
  return findSubtitles
    ? t("Open your video, then choose Start translation.")
    : t("Open your video, then draw a box around its subtitles.");
}

/** Finding or repairing the engine. Core must not be restarted or written to meanwhile. */
export function recoveringEngine({ engine, busy }: UiSnapshot): boolean {
  return (
    Boolean(engine?.searching) ||
    (engine?.phase === "folderMissing" && (busy === "saving" || engine.repairPercent != null))
  );
}

export function deriveHomePresentation(snapshot: UiSnapshot): HomePresentation {
  if (snapshot.busy === "loading") {
    return {
      state: "checking",
      statusLabel: t("Checking"),
      title: t("Getting things ready"),
      description: t("Checking translation, recognition, and your subtitle area."),
      action: "none",
      actionLabel: t("Checking this PC…"),
      actionIcon: "spinner",
      actionDisabled: true,
      supportLine: "",
      supportTone: "neutral",
    };
  }

  if (snapshot.running) {
    const warning = snapshot.captureWarning;
    const reader = snapshot.readerSession;
    const readerLine = reader?.reason ? describeFallback(reader.reader, reader.reason) : "";
    return {
      state: "running",
      statusLabel: t("Running"),
      title: t("Subtitles are live"),
      description: "",
      action: "stop",
      actionLabel: snapshot.busy === "stopping" ? t("Stopping…") : t("Stop translation"),
      actionIcon: "stop",
      actionDisabled: snapshot.busy !== "idle",
      supportLine: [readerLine, warning && describeCaptureWarning(warning)]
        .filter(Boolean)
        .join(" · "),
      supportTone: warning || readerLine ? "warning" : "success",
    };
  }

  if (snapshot.busy === "selecting") {
    return {
      ...deriveHomePresentation({ ...snapshot, busy: "idle" }),
      statusLabel: t("Select area"),
      actionLabel: t("Confirm in the selector…"),
      actionDisabled: true,
    };
  }

  if (snapshot.busy === "warming" || snapshot.busy === "starting") {
    return {
      state: "checking",
      statusLabel: t("Starting"),
      title: t("Starting translation"),
      description:
        noticeText(snapshot.startStep) ||
        t("The first start takes a little longer while the engine warms up."),
      action: "none",
      actionLabel: t("Starting…"),
      actionIcon: "spinner",
      actionDisabled: true,
      supportLine: "",
      supportTone: "neutral",
    };
  }

  const phase = snapshot.engine?.phase ?? "unknown";
  if (phase === backendUnavailablePhase) {
    return {
      state: "attention",
      statusLabel: t("Backend offline"),
      title: t("Start the browser backend"),
      description: t("Browser mode reads the engine through the local HTTP backend."),
      action: "none",
      actionLabel: t("Backend unavailable"),
      actionIcon: "alert",
      actionDisabled: true,
      supportLine: t("Run dev-browser.cmd to start the page with its backend"),
      supportTone: "danger",
    };
  }

  if (phase === "folderMissing" || snapshot.engine?.searching) {
    const { missingDrive, repairBytes, repairPercent, recoveryError } = snapshot.engine!;
    const repairing = repairPercent != null;
    const checking =
      !repairing &&
      !recoveryError &&
      (repairBytes == null || (snapshot.busy === "saving" && !snapshot.notice));
    return {
      state: repairing ? "checking" : "attention",
      statusLabel: t("Setup needed"),
      title: repairing
        ? t("Repairing the engine")
        : recoveryError
          ? recoveryError === "ENGINE_FOLDER_SAVE"
            ? t("Couldn’t save the folder")
            : t("Couldn’t check the files")
          : missingDrive
            ? t("Connect drive {drive}:", { drive: missingDrive })
            : t("Engine folder not found"),
      description: "",
      action: "repairFolder",
      actionLabel: repairing
        ? t("Cancel")
        : recoveryError
          ? t("Try again")
          : checking || repairBytes == null
            ? t("Checking files…")
            : t("Repair ({size})", { size: formatBytes(repairBytes) }),
      actionIcon: checking ? "spinner" : recoveryError ? "wrench" : "download",
      actionDisabled: !repairing && (checking || snapshot.busy !== "idle"),
      supportLine: "",
      supportTone: "warning",
    };
  }

  if (missingPhases.has(phase) && !snapshot.settings.translation.localEngine.model) {
    return {
      state: "notReady",
      statusLabel: t("Setup needed"),
      title: t("Set up private translation"),
      description: t("A guided setup downloads and tests the translation engine, about 1.1 GB."),
      action: "setup",
      actionLabel: t("Set up translation"),
      actionIcon: "download",
      actionDisabled: false,
      supportLine: "",
      supportTone: "warning",
    };
  }

  if (preparingPhases.has(phase)) {
    return {
      state: "checking",
      statusLabel: phase === "busy" ? t("Busy") : t("Preparing"),
      title: phase === "busy" ? t("Waiting for the engine") : t("Warming up translation"),
      description:
        phase === "busy"
          ? t("The engine is finishing another operation. Check again when it is ready.")
          : t("The engine is checking its model. You can start when it is ready."),
      action: "none",
      actionLabel: phase === "busy" ? t("Waiting for engine…") : t("Preparing engine…"),
      actionIcon: "spinner",
      actionDisabled: true,
      supportLine: "",
      supportTone: "neutral",
    };
  }

  if (repairPhases.has(phase) || !readyPhases.has(phase)) {
    const supportCode = snapshot.engine?.supportCode;
    const windows = engineNeedsWindows(snapshot);
    return {
      state: "attention",
      statusLabel: t("Needs repair"),
      title: t("Translation needs a repair"),
      description: windows
        ? t(packageManaged)
        : t("Your settings are safe. Repair checks and restores the engine."),
      action: "repair",
      actionLabel: windows ? t("Open Windows Settings") : t("Check & Repair"),
      actionIcon: "wrench",
      actionDisabled: false,
      supportLine: supportCode ? t("Support code") : "",
      supportCode,
      supportTone: "danger",
    };
  }

  const { ready, offer, windowsTag } = forSettings(snapshot.settings, snapshot.ocrLanguages);
  const attempt = snapshot.recognitionInstall;
  const install =
    attempt && sameLanguage(attempt.source, snapshot.settings.sourceLanguage) ? attempt : undefined;
  if (resolveLanguage(snapshot.settings.sourceLanguage) && !ready) {
    if (offer || !windowsTag)
      return {
        state: "notReady",
        statusLabel: t("Almost ready"),
        title: offer ? t("Install the subtitle reader") : t("Choose another recognition profile"),
        description: offer
          ? t("Download this reader to read the original subtitles.")
          : t("The selected reader cannot read this source language."),
        action: offer ? "installOcr" : "none",
        actionLabel: offer ? packLabel(offer) : t("Reader unavailable"),
        actionIcon: "text",
        actionDisabled: !offer || snapshot.busy !== "idle",
        supportLine: "",
        supportTone: "warning",
      };
    return {
      state: "notReady",
      statusLabel: t("Almost ready"),
      title: t("Install the recognition language"),
      description: t("Windows needs this language to read the original subtitles."),
      action: "installOcr",
      actionLabel: t("Install recognition language"),
      actionIcon: "text",
      actionDisabled: snapshot.busy !== "idle",
      supportLine: install ? describeInstall(install) : "",
      supportTone: install?.outcome.startsWith("restart") ? "warning" : "danger",
    };
  }

  return {
    state: "ready",
    statusLabel: t("Ready"),
    title: homeGreeting(),
    // Recovered settings own the user's attention until their notice is closed.
    description:
      snapshot.settings.findSubtitles ||
      snapshot.region ||
      snapshot.lastAreas ||
      pendingSettingsRecovery(snapshot)
        ? ""
        : firstSessionText(false),
    action: "start",
    // With finding on, Start needs no area. With it off, the area comes first.
    actionLabel: snapshot.settings.findSubtitles
      ? t("Start translation")
      : t("Select subtitle area"),
    actionIcon: snapshot.settings.findSubtitles ? "play" : "area",
    actionDisabled: snapshot.busy !== "idle",
    supportLine: "",
    supportTone: "success",
  };
}

const readerNames: Record<string, string> = {
  embedded: "the built-in reader",
  pack: "the downloaded reader",
  windows: "Windows OCR",
};

const fallbackReasons: Record<string, string> = {
  packMissing: "its reader pack is not installed",
  packCorrupt: "its reader pack is damaged",
  initFailed: "the preferred reader could not start",
  windowsLanguageMissing: "the Windows language is not installed",
  readerUnavailable: "the preferred reader is unavailable",
};

/** Names the reader a session fell back to, and why, without internal ids. */
export function describeFallback(reader: string, reason: string): string {
  const name = readerNames[reader.split(":")[0]] ?? readerNames.embedded;
  const why = fallbackReasons[reason] ?? fallbackReasons.readerUnavailable;
  return t("Reading with {reader} because {reason}.", { reader: t(name), reason: t(why) });
}

export function settingsReadReason(snapshot: UiSnapshot) {
  if (snapshot.settingsRead === "error")
    return t("Couldn’t load settings. Check the app connection and try again.");
  return snapshot.settingsRead === "loading" ? t("Loading settings…") : "";
}

/** Long operations publish progress even when they share the saving state. */
export function operationReason(snapshot: UiSnapshot): string {
  switch (snapshot.busy) {
    case "loading":
      return t("Loading settings…");
    case "starting":
    case "warming":
      return noticeText(snapshot.startStep) || t("Starting translation");
    case "stopping":
      return t("Stopping…");
    case "selecting":
      return t("Confirm in the selector…");
    case "saving":
      return noticeText(snapshot);
    default:
      return "";
  }
}
