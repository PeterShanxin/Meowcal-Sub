import { t } from "../i18n";
import type { AppSettings, UiSnapshot } from "./contracts";
import { localizedName, resolveLanguage, type SubtitleLanguage } from "./languages";
import { profileOf } from "./recognition";
import { packTransfer, withEstimate, type PackTransfer } from "./setup-progress";

/** A recognizer pack as Core lists it (ADR-0012). */
export interface PackInfo {
  id: string;
  size: number;
  installed: boolean;
  tags: string[];
  license: string;
}

export interface PackList {
  packs: PackInfo[];
  installing: string | null;
}

export type PackEvent = { id: string } & (
  | { state: "started" | "finished" | "cancelled" }
  | { state: "progress"; line: string }
  | { state: "failed"; error: string }
);

/** What a pack is doing now, or why its last action failed. */
export type Activity =
  | { kind: "downloading"; transfer: PackTransfer }
  | { kind: "removing" }
  | { kind: "failed"; error: string; retry: "install" | "remove" };

/** Downloads can finish while Settings is closed. Keep other repair findings intact. */
export function listenForRepairedPacks(owner: {
  current(): Pick<UiSnapshot, "damagedPacks">;
  publish(patch: Partial<UiSnapshot>): void;
}) {
  return window.TauriBridge.event.listen("recognition-pack", ({ payload }) => {
    const event = payload as PackEvent;
    const damaged = owner.current().damagedPacks;
    if (event.state !== "finished" || !damaged?.has(event.id)) return;
    const next = new Set(damaged);
    next.delete(event.id);
    owner.publish({ damagedPacks: next });
  });
}

export type PackStatus =
  "available" | "installed" | "needsRepair" | "downloading" | "removing" | "failed";

export interface PackRow {
  id: string;
  languages: string[];
  size: number;
  license: string;
  status: PackStatus;
  activity?: Activity;
}

export const CANCELLED = "PACK_INSTALL_CANCELLED";

export function applyPackEvent(
  activity: ReadonlyMap<string, Activity>,
  event: PackEvent,
): Map<string, Activity> {
  const next = new Map(activity);
  const current = next.get(event.id);
  switch (event.state) {
    case "started":
      next.set(event.id, { kind: "downloading", transfer: {} });
      break;
    case "progress": {
      const transfer = packTransfer(event.line);
      if (transfer && current?.kind === "downloading")
        // A stall note keeps the last measured percentage on screen.
        next.set(event.id, {
          kind: "downloading",
          transfer: transfer.note ? { ...current.transfer, note: transfer.note } : transfer,
        });
      break;
    }
    case "failed":
      next.set(event.id, { kind: "failed", error: event.error, retry: "install" });
      break;
    case "finished":
    case "cancelled":
      next.delete(event.id);
      break;
  }
  return next;
}

/** Whether `entry` can read with `pack`: only admitted readers count. */
function usesPack(entry: SubtitleLanguage, id: string) {
  return entry.readers.some((r) => r.kind === "pack" && r.id === id);
}

function languagesOf(pack: PackInfo, locale: string) {
  const entries = pack.tags
    .map((tag) => resolveLanguage(tag))
    .filter((entry) => entry !== undefined);
  const admitted = entries.filter((entry) => usesPack(entry, pack.id));
  return (admitted.length ? admitted : entries).map((entry) => localizedName(entry, locale));
}

function preferredPack(settings: AppSettings) {
  if (profileOf(settings) !== "automatic") return;
  const entry = resolveLanguage(settings.sourceLanguage);
  const first = entry?.readers.find((reader) => reader.modes.includes("automatic"));
  return first?.kind === "pack" && !first.installed ? first.id : undefined;
}

/**
 * Every pack an admitted reader uses, plus any other pack already on disk so
 * its space can be reclaimed. Dismissing Home's hint never removes a row.
 */
export function packRows(
  list: readonly PackInfo[],
  activity: ReadonlyMap<string, Activity>,
  needsRepair: ReadonlySet<string>,
  settings: AppSettings,
  locale: string,
): PackRow[] {
  const preferred = preferredPack(settings);
  const rows = list
    .filter(
      (pack) =>
        pack.installed ||
        needsRepair.has(pack.id) ||
        pack.tags.some((tag) => {
          const entry = resolveLanguage(tag);
          return entry && usesPack(entry, pack.id);
        }),
    )
    .map((pack): PackRow => {
      const busy = activity.get(pack.id);
      const status: PackStatus = busy
        ? busy.kind
        : needsRepair.has(pack.id)
          ? "needsRepair"
          : pack.installed
            ? "installed"
            : "available";
      return {
        id: pack.id,
        languages: languagesOf(pack, locale),
        size: pack.size,
        license: pack.license,
        status,
        activity: busy,
      };
    });
  return rows.sort((a, b) => Number(b.id === preferred) - Number(a.id === preferred));
}

export const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1);

/** Both parts use the unit of `formatBytes` for the whole size. */
const progressOf = (done: number, total: number) =>
  total >= 1e9
    ? t("{done} of {total} GB", {
        done: (done / 1e9).toFixed(2),
        total: (total / 1e9).toFixed(2),
      })
    : t("{done} of {total} MB", { done: megabytes(done), total: megabytes(total) });

/** "5.2 of 11.9 MB · About 12 sec left" while the size and percentage are known. */
export function transferText(size: number, transfer: PackTransfer) {
  if (transfer.percent === undefined) return t("Starting download…");
  const text = transfer.file
    ? t("File {part} of {total}: {percent}%", { ...transfer.file })
    : size
      ? progressOf(transfer.bytes ?? (size * transfer.percent) / 100, size)
      : `${transfer.percent}%`;
  return withEstimate(text, transfer.etaSeconds ?? 0);
}

export function stallText(transfer: PackTransfer) {
  if (transfer.note === "backup") return t("Trying a backup download source…");
  if (transfer.note === "waiting") return t("Waiting for download data…");
  if (transfer.note === "reconnecting") return t("Reconnecting…");
  return null;
}

const failures: ReadonlyArray<[RegExp, string]> = [
  [
    /ENGINE_DOWNLOAD_(?:HTTP|PAGE|REQUEST|STREAM|RANGE|INCOMPLETE|CLIENT)|CORE_REQUEST_TIMEOUT/,
    "Download failed. Check your connection.",
  ],
  [
    /OCR_PACK_DAMAGED|OCR_PACK_CLASS_MISMATCH/,
    "The reader files failed verification. Try again to download them.",
  ],
  [/ENGINE_DISK_SPACE/, "The installation drive is full. Free up some space, then try again."],
  [
    /ENGINE_FILE_IN_USE/,
    "Security software may be using a reader file. Wait a minute, then try again.",
  ],
  [
    /OCR_PACK_STORAGE|ENGINE_DOWNLOAD_(?:WRITE|FLUSH|FINALIZE)|ENGINE_(?:PARTIAL|REPLACE)/,
    "Couldn’t write the reader files. Check free disk space and try again.",
  ],
  [/OCR_PACK_IN_USE|TRANSLATION_ACTIVE/, "Stop translation first, then try again."],
  [/PACK_OPERATION_BUSY/, "Another reader download is running. Try again when it finishes."],
];

/** A plain reason for a failed pack action; full diagnostics stay in the details. */
export function failureText(error: string) {
  // Later codes belong to an operation or an earlier source, not to this failure.
  const code = /^\w*/.exec(error)![0];
  return t(
    failures.find(([pattern]) => pattern.test(code))?.[1] ??
      "Couldn’t finish this action. Try again.",
  );
}
