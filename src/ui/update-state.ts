import type { PendingUpdate } from "./contracts";
import { t } from "../i18n";
/**
 * What the Settings screen shows about updates, and how a download's progress
 * events turn into a number.
 *
 * Kept apart from the plugin call itself so both are testable: the reducer here
 * never touches `window`, and `tauri-bridge` never decides wording.
 */

export type UpdateStatus =
  | { kind: "store" }
  | { kind: "storeAvailable" }
  | { kind: "portableAvailable"; version: string }
  | { kind: "unsupported" }
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "preparing" }
  | { kind: "restarting" }
  | { kind: "upToDate" }
  | { kind: "available"; version: string; notes: string | null }
  | { kind: "downloading"; version: string; percent: number | null }
  /**
   * The download stopped. The next try goes on from `percent`. Without it, or
   * when the source no longer has the file, the user checks again.
   */
  | { kind: "interrupted"; version: string; percent: number | null; gone?: boolean }
  | { kind: "installing"; version: string }
  | { kind: "error"; step: "check"; errorKind: UpdateCheckErrorKind }
  | { kind: "error"; step: "prepare" | "verify" | "install" | "restart" | "store" | "portable" };

export const STORE_UPDATE = "store";
interface PortableUpdate {
  portableVersion: string;
}
export type CheckedUpdate = PendingUpdate | typeof STORE_UPDATE | PortableUpdate;

export function checkedStatus(update: CheckedUpdate | null): UpdateStatus {
  return update === STORE_UPDATE
    ? { kind: "storeAvailable" }
    : update && "portableVersion" in update
      ? { kind: "portableAvailable", version: update.portableVersion }
      : update
        ? { kind: "available", version: update.version, notes: update.notes }
        : { kind: "upToDate" };
}

export function checkErrorKind(message: string): UpdateCheckErrorKind {
  if (/timed?\s*out|timeout/i.test(message)) return "timeout";
  return /network|connect|dns|error sending request/i.test(message) ? "network" : "unknown";
}

export function isUpdateAvailable({ kind }: UpdateStatus): boolean {
  return kind === "available" || kind === "storeAvailable" || kind === "portableAvailable";
}

export type UpdateAction = "check" | "install" | "restart" | "open" | "none";

export interface UpdatePresentation {
  headline: string;
  detail: string;
  action: UpdateAction;
  actionLabel: string;
  actionDisabled: boolean;
  /** Release notes, only when there is something worth reading before applying. */
  notes: string | null;
}

/** Bytes seen so far against the total the server declared, if it declared one. */
export interface DownloadProgress {
  received: number;
  total: number | null;
}

/**
 * A progress event from `downloadAndInstall`.
 *
 * `Started` carries the total and what an earlier try already holds, `Progress` carries one chunk's length - never a
 * running total - and `Finished` carries nothing. Treating `chunkLength` as a
 * position is the mistake this shape invites.
 */
export type DownloadEvent =
  | { event: "Started"; data?: { contentLength?: number | null; received?: number } }
  | { event: "Progress"; data?: { chunkLength?: number | null } }
  | { event: "Finished" };

export const NO_DOWNLOAD: DownloadProgress = { received: 0, total: null };

export function advanceDownload(
  progress: DownloadProgress,
  event: DownloadEvent,
): DownloadProgress {
  switch (event.event) {
    case "Started": {
      const total = event.data?.contentLength ?? null;
      return { received: event.data?.received ?? 0, total: total && total > 0 ? total : null };
    }
    case "Progress":
      return {
        ...progress,
        received: progress.received + (event.data?.chunkLength ?? 0),
      };
    case "Finished":
      return { ...progress, received: progress.total ?? progress.received };
  }
}

/**
 * Whole percent, or `null` when the server never said how large the download
 * is. A bar that cannot be honest about its position should not draw one.
 */
export function downloadPercent(progress: DownloadProgress): number | null {
  if (progress.total === null || progress.total <= 0) return null;
  const ratio = progress.received / progress.total;
  return Math.min(100, Math.max(0, Math.round(ratio * 100)));
}

/** What to show after a download stopped. An unfinished file is never at 100%. */
export function interruptedUpdate(
  version: string,
  progress: DownloadProgress,
  message: string,
): UpdateStatus & { kind: "interrupted" } {
  const percent = Math.min(99, downloadPercent(progress) ?? 0) || null;
  return { kind: "interrupted", version, percent, gone: /no longer be downloaded/.test(message) };
}

function installedLine(currentVersion: string | null): string {
  return currentVersion
    ? t("Installed version {version}", { version: currentVersion })
    : t("Installed version unknown");
}

export function deriveUpdatePresentation(
  status: UpdateStatus,
  currentVersion: string | null,
): UpdatePresentation {
  switch (status.kind) {
    case "store":
      return {
        headline: t("Microsoft Store updates"),
        detail: installedLine(currentVersion),
        action: "check",
        actionLabel: t("Check for updates"),
        actionDisabled: false,
        notes: null,
      };
    case "portableAvailable":
      return {
        headline: t("Version {version} is available", { version: status.version }),
        detail: t(
          "Download the ZIP, extract it to a new folder, quit Meowcal Sub, and open the new copy.",
        ),
        action: "install",
        actionLabel: t("Download portable ZIP"),
        actionDisabled: false,
        notes: null,
      };
    case "storeAvailable":
      return {
        headline: t("An update is available"),
        detail: t("Install the update from Microsoft Store."),
        action: "open",
        actionLabel: t("Open Microsoft Store"),
        actionDisabled: false,
        notes: null,
      };
    case "unsupported":
      return {
        headline: t("Updates"),
        detail: t("Updating is handled by the installed app, not the browser preview."),
        action: "none",
        actionLabel: t("Unavailable here"),
        actionDisabled: true,
        notes: null,
      };
    case "restarting":
      return {
        headline: t("Restarting…"),
        detail: t("Meowcal Sub will close and reopen on its own."),
        action: "none",
        actionLabel: t("Restarting…"),
        actionDisabled: true,
        notes: null,
      };
    case "preparing":
      return {
        headline: t("Preparing update…"),
        detail: t("The download will start automatically."),
        action: "none",
        actionLabel: t("Preparing…"),
        actionDisabled: true,
        notes: null,
      };
    case "checking":
      return {
        headline: t("Checking for updates…"),
        detail: installedLine(currentVersion),
        action: "none",
        actionLabel: t("Checking…"),
        actionDisabled: true,
        notes: null,
      };
    case "upToDate":
      return {
        headline: t("Meowcal Sub is up to date"),
        detail: installedLine(currentVersion),
        action: "check",
        actionLabel: t("Check again"),
        actionDisabled: false,
        notes: null,
      };
    case "available":
      return {
        headline: t("Version {version} is available", { version: status.version }),
        detail: t(
          "Installing closes Meowcal Sub, replaces it, and reopens it. Your settings and engine stay.",
        ),
        action: "install",
        actionLabel: t("Download and install"),
        actionDisabled: false,
        notes: status.notes,
      };
    case "downloading":
      return {
        headline: t("Downloading {version}…", { version: status.version }),
        detail:
          status.percent === null
            ? t("Download size unknown; this may take a moment.")
            : t("{percent}% downloaded", { percent: status.percent }),
        action: "none",
        actionLabel: t("Downloading…"),
        actionDisabled: true,
        notes: null,
      };
    case "interrupted": {
      const resumable = status.percent !== null && !status.gone;
      return {
        headline: t("Version {version} is not fully downloaded", { version: status.version }),
        detail: status.gone
          ? t("This version can no longer be downloaded. Check for a newer one.")
          : resumable
            ? t("{percent}% is here. Check your connection, then go on from there.", {
                percent: status.percent ?? 0,
              })
            : t("Check your connection and try again."),
        action: resumable ? "install" : "check",
        actionLabel: status.gone
          ? t("Check for updates")
          : resumable
            ? t("Continue download")
            : t("Try again"),
        actionDisabled: false,
        notes: null,
      };
    }
    case "installing":
      return {
        headline: t("Installing {version}…", { version: status.version }),
        detail: t("Meowcal Sub will close and reopen on its own."),
        action: "none",
        actionLabel: t("Installing…"),
        actionDisabled: true,
        notes: null,
      };
    case "error":
      return updateFailure(status);
    case "idle":
      return {
        headline: t("Updates"),
        detail: installedLine(currentVersion),
        action: "check",
        actionLabel: t("Check for updates"),
        actionDisabled: false,
        notes: null,
      };
  }
}

function updateFailure(status: Extract<UpdateStatus, { kind: "error" }>): UpdatePresentation {
  const base = { actionDisabled: false, notes: null };
  switch (status.step) {
    case "check":
      return {
        ...base,
        headline: t("Update check failed"),
        detail:
          status.errorKind === "unknown"
            ? t("Couldn’t get update information. Try again later.")
            : t("Cannot reach the update service right now. Try again."),
        action: "check",
        actionLabel: t("Try again"),
      };
    case "prepare":
      return {
        ...base,
        headline: t("Update preparation failed"),
        detail: t("Meowcal Sub couldn’t prepare for the update. Try installing again."),
        action: "install",
        actionLabel: t("Retry installation"),
      };
    case "verify":
      return {
        ...base,
        headline: t("Update verification failed"),
        detail: t(
          "The package failed signature verification and was discarded. Check for updates again.",
        ),
        action: "check",
        actionLabel: t("Check for updates"),
      };
    case "install":
      return {
        ...base,
        headline: t("Installer failed to start"),
        detail: t("Translation has stopped. Retrying downloads and verifies the package again."),
        action: "install",
        actionLabel: t("Retry installation"),
      };
    case "restart":
      return {
        ...base,
        headline: t("Restart failed"),
        detail: t("The update may already be installed. Quit Meowcal Sub and reopen it."),
        action: "restart",
        actionLabel: t("Retry restart"),
      };
    case "store":
      return {
        ...base,
        headline: t("Couldn’t open Microsoft Store"),
        detail: t("Try again or open Microsoft Store from Start."),
        action: "open",
        actionLabel: t("Open Microsoft Store"),
      };
    case "portable":
      return {
        ...base,
        headline: t("Couldn’t open the download page"),
        detail: t("Check your default browser and open the download page again."),
        action: "open",
        actionLabel: t("Open download page"),
      };
  }
}

export const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
/**
 * Waits after automatic checks that no source answered. A PC that just woke
 * often has no network yet, so the first is shorter than the native tick. The
 * last one repeats, so a source that stays away is not asked every minute.
 */
const UPDATE_RETRY_DELAYS_MS = [30, 5 * 60, 15 * 60, 60 * 60].map((s) => s * 1000);

export function updateRetryDelayMs(failures: number): number {
  return UPDATE_RETRY_DELAYS_MS[Math.min(failures, UPDATE_RETRY_DELAYS_MS.length) - 1];
}

/**
 * Each update source (GitHub, then the release mirror when GitHub fails) gets
 * this long to answer. The whole check gets both, plus a little for the IPC
 * round trips, so the mirror is still asked when GitHub hangs instead of
 * refusing.
 */
export const UPDATE_SOURCE_TIMEOUT_MS = 8_000;
export const UPDATE_CHECK_TIMEOUT_MS = 2 * UPDATE_SOURCE_TIMEOUT_MS + 2_000;

export type UpdateCheckIntent = "manual" | "automatic";
export type UpdateCheckErrorKind = "timeout" | "network" | "unknown";
export interface UpdateCheckDiagnostic {
  requestId: number;
  source: UpdateCheckIntent;
  intent: UpdateCheckIntent;
  phase: "started" | "manualTakeover" | "finished";
  startedAtMs: number;
  elapsedMs: number;
  result?: "upToDate" | "available" | "failed" | "timeout" | "cancelled";
  errorKind?: UpdateCheckErrorKind;
}

export interface AutoUpdateCheckSettings {
  autoCheckUpdates?: boolean;
  lastUpdateCheckTimeMs?: number | null;
}

export function shouldCheckForUpdatesAutomatically(
  settings: AutoUpdateCheckSettings,
  nowMs: number,
  intervalMs: number = UPDATE_CHECK_INTERVAL_MS,
): boolean {
  if (settings.autoCheckUpdates === false) {
    return false;
  }
  const last = settings.lastUpdateCheckTimeMs;
  if (typeof last !== "number" || !Number.isFinite(last)) {
    return true;
  }
  const elapsed = nowMs - last;
  return elapsed >= intervalMs || elapsed < 0;
}
