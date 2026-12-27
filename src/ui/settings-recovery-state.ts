import { getLocale, t } from "../i18n";
import type { UiSnapshot } from "./contracts";

/** What `get_display_context` reports when this run did not read its settings file normally. */
export interface SettingsRecovery {
  /** `inUse`: the file could not be opened. It is unchanged, and this run cannot save. */
  kind: "restored" | "inUse" | "defaults";
  /** When the copy in use was saved; `null` when there was none and defaults stand in. */
  backupSavedAtMs: number | null;
  damagedFile: string | null;
  /** False in the Microsoft Store and portable versions, which cannot restart themselves. */
  canRestart: boolean;
}

/** Kept for one run of the app, so a page reload does not bring a closed notice back. */
export const DISMISSED_KEY = "meowcal.settingsRecoveryDismissed";

export function pendingSettingsRecovery(snapshot: UiSnapshot): SettingsRecovery | null {
  const recovery = snapshot.settingsRecovery;
  return recovery && sessionStorage.getItem(DISMISSED_KEY) !== "1" ? recovery : null;
}

/** What helps when the file was in use at startup: this run cannot save, a new one may. */
export function reopenAction(
  recovery: SettingsRecovery | null | undefined,
): { label: string; run: () => Promise<unknown> } | null {
  if (recovery?.kind !== "inUse") return null;
  // `TauriBridge.updates` exists in every native build, so it cannot decide this.
  const { updates } = window.TauriBridge;
  return recovery.canRestart && updates
    ? { label: t("Reopen Meowcal"), run: () => updates.restart() }
    : { label: t("Quit Meowcal"), run: () => window.TauriBridge.invoke("quit_initial_setup") };
}

function savedAt(ms: number): string {
  const date = new Date(ms);
  return new Intl.DateTimeFormat(getLocale(), {
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }),
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

export function recoveryText({ kind, backupSavedAtMs }: SettingsRecovery): string {
  if (kind === "defaults")
    return t(
      "Your settings file could not be read and there was no usable copy. Meowcal is back to its default settings.",
    );
  if (backupSavedAtMs === null)
    return kind === "restored"
      ? t("Your settings file could not be read, so Meowcal restored its saved copy.")
      : t(
          "Another program may be using your settings file, so Meowcal left it unchanged and runs with default settings. New changes are not saved until you reopen Meowcal.",
        );
  const date = savedAt(backupSavedAtMs);
  return kind === "restored"
    ? t("Your settings file could not be read, so Meowcal restored the copy from {date}.", { date })
    : t(
        "Another program may be using your settings file, so Meowcal left it unchanged and runs with the copy from {date}. New changes are not saved until you reopen Meowcal.",
        { date },
      );
}
