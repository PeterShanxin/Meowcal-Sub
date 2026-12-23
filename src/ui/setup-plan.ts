import { getLocale, t } from "../i18n";
import {
  applyLanguageSelection,
  languageLabel,
  languages,
  sourceLanguages,
  resolveLanguage,
  sameLanguage,
  type LanguagePair,
} from "./languages";
import { stallText, transferText } from "./recognition-packs";
import { automaticStep, packTransfer, setupProgress, type PackTransfer } from "./setup-progress";

/** Written by `InitialSetup` once Setup completes. */
export const SETUP_DONE_KEY = "meowcal.setupAcknowledged";

/** Setup's screens, in order. An existing installation sees only `ready`. */
export const setupSteps = ["welcome", "languages", "downloads", "install", "ready"] as const;
export type SetupStep = (typeof setupSteps)[number];

/** What Core's `status.downloads` reports (Core 0.3.3 and later). */
export interface CoreDownloads {
  modelBytes: number;
  runtimeBundled: boolean;
  runtimeBytes: number | null;
  verified: boolean;
  /** Bytes the install adds for the Snapdragon NPU runtime; `null` where it is skipped. */
  accelerationBytes: number | null;
}

export type ItemId = "runtime" | "model" | "acceleration" | `reader:${string}`;
export type ItemState = "waiting" | "active" | "done" | "failed" | "skipped";

export interface SetupItem {
  id: ItemId;
  name: string;
  detail: string;
  /** Bytes this item downloads; 0 when nothing is downloaded. */
  bytes: number;
  /** Size known only roughly because this Core does not report it. */
  approximate?: boolean;
  reader?: { id: string; selected: boolean };
}

export interface ItemProgress {
  state: ItemState;
  percent?: number;
  /** Core's latest line for this item; shown in the current UI language. */
  line?: string;
  /** Snapdragon acceleration could not be installed; translation still works. */
  unavailable?: boolean;
  /** The subtitle reader's download, from Core's pack progress. */
  transfer?: PackTransfer;
}

// HY-MT1.5 1.8B Q4_K_M in the engine manifest; a Core without `downloads` installs the same file.
const MODEL_BYTES = 1_133_080_512;

export function stepsFor(existingEngine: boolean): readonly SetupStep[] {
  return existingEngine ? ["ready"] : setupSteps;
}

export function formatBytes(bytes: number): string {
  if (!bytes) return t("{size} MB", { size: "0" });
  if (bytes >= 1e9) return t("{size} GB", { size: (bytes / 1e9).toFixed(2) });
  if (bytes >= 1e6) return t("{size} MB", { size: (bytes / 1e6).toFixed(bytes >= 1e8 ? 0 : 1) });
  return t("{size} KB", { size: Math.max(1, Math.round(bytes / 1e3)) });
}

/** Required translation files, in install order. */
export function engineItems(downloads: CoreDownloads | null): SetupItem[] {
  const items: SetupItem[] = [];
  const bundled = downloads?.runtimeBundled ?? false;
  items.push({
    id: "runtime",
    name: t("Translation engine"),
    detail: bundled || downloads?.runtimeBytes == null ? "" : t("Runs the model on this PC"),
    bytes: bundled ? 0 : (downloads?.runtimeBytes ?? 0),
  });
  items.push({
    id: "model",
    name: t("Translation model"),
    detail: t("Tencent HY-MT1.5 · translates on this PC"),
    bytes: downloads?.modelBytes ?? MODEL_BYTES,
    approximate: !downloads,
  });
  if (downloads?.accelerationBytes) {
    items.push({
      id: "acceleration",
      name: t("Snapdragon NPU acceleration"),
      detail: t("Faster translation on this PC. Not required to translate."),
      bytes: downloads.accelerationBytes,
    });
  }
  return items;
}

export function builtInSubtitleLanguages(): string[] {
  return sourceLanguages
    .filter(({ value }) =>
      resolveLanguage(value)?.readers.some((reader) => reader.kind === "embedded"),
    )
    .map(({ value }) => languageLabel(value));
}

/** A single download can add multiple admitted source languages. */
export function readerItems(
  needed: string | undefined,
  choices: ReadonlyMap<string, boolean>,
): SetupItem[] {
  const packs = new Map<string, { bytes: number; names: string[] }>();
  for (const { value } of sourceLanguages) {
    for (const reader of resolveLanguage(value)?.readers ?? []) {
      if (reader.kind !== "pack" || reader.installed) continue;
      const pack = packs.get(reader.id);
      if (pack) pack.names.push(languageLabel(value));
      else packs.set(reader.id, { bytes: reader.size, names: [languageLabel(value)] });
    }
  }
  const list = new Intl.ListFormat(getLocale());
  return Array.from(packs, ([id, { bytes, names }]) => {
    const languages = list.format(names);
    return {
      id: `reader:${id}`,
      name: t("{language} subtitle reader", { language: languages }),
      detail: languages,
      bytes,
      reader: { id, selected: choices.get(id) ?? id === needed },
    };
  });
}

export function included(item: SetupItem): boolean {
  return !item.reader || item.reader.selected;
}

export function totalBytes(items: readonly SetupItem[]): number {
  return items.filter(included).reduce((sum, item) => sum + item.bytes, 0);
}

const ENGINE_CHECK_LINE = "Warming up and checking";

const itemLines: Array<[ItemId, RegExp]> = [
  ["model", /^(?:Model(?: download)?\b|Downloading Tencent HY-MT|Verifying the HY-MT model)/],
  [
    "runtime",
    /^(?:Runtime: |Downloading the translation runtime|Preparing the bundled translation runtime|Installing or repairing the translation runtime)/,
  ],
  ["acceleration", /^(?:Acceleration\b|Downloading the optional Snapdragon)/],
];

/** The item a Core install line belongs to and how far along it is, or `null`. */
export function itemProgress(
  line: string,
): { id: ItemId; percent?: number; unavailable?: true } | null {
  if (line.endsWith("Snapdragon acceleration is unavailable."))
    return { id: "acceleration", unavailable: true };
  if (line === "Translation runtime verified.") return { id: "runtime", percent: 100 };
  if (line === "HY-MT model already downloaded.") return { id: "model", percent: 100 };
  // The sample check runs on the downloaded model, so it stays on that row.
  if (line.startsWith(ENGINE_CHECK_LINE) || line.startsWith("Local Translation Engine verified"))
    return { id: "model" };
  const id = itemLines.find(([, pattern]) => pattern.test(line))?.[0];
  if (!id) return null;
  if (line === "Verifying the HY-MT model...") return { id, percent: 100 };
  const part = /^Acceleration (\d+)\/(\d+): (\d{1,3})%/.exec(line);
  if (part) {
    const total = Math.max(1, Number(part[2]));
    const done = Math.min(total, Math.max(1, Number(part[1]))) - 1;
    return { id, percent: Math.round((done * 100 + Math.min(100, Number(part[3]))) / total) };
  }
  const percent = /^(?:Model|Runtime|Acceleration): (\d{1,3})%/.exec(line);
  return percent ? { id, percent: Math.min(100, Number(percent[1])) } : { id };
}

/** Plain words for a Core install line, or null for a status-only line. */
function lineText(line: string): string | null {
  return setupProgress(line) ?? automaticStep(line) ?? null;
}

/**
 * Core's backend comparison runs after the optional acceleration and measures
 * it, so it stays on that row, or on the model row when there is none.
 */
function calibrationItem(rows: Readonly<Record<string, ItemProgress>>): ItemId | null {
  if (!("acceleration" in rows)) return "model";
  return rows.acceleration.state === "skipped" ? null : "acceleration";
}

/**
 * Applies a Core line to the rows. An item that becomes active completes every
 * earlier engine item, because Core installs them in this order.
 */
export function applyLine(
  rows: Readonly<Record<string, ItemProgress>>,
  order: readonly ItemId[],
  line: string,
): Record<string, ItemProgress> | null {
  const calibration = automaticStep(line) === undefined ? null : calibrationItem(rows);
  const update = itemProgress(line) ?? (calibration && { id: calibration });
  if (!update || !(update.id in rows)) return null;
  const previous = rows[update.id];
  const next: Record<string, ItemProgress> = {
    ...rows,
    [update.id]: update.unavailable
      ? { state: "skipped", unavailable: true }
      : {
          state: "active",
          percent: update.percent ?? previous.percent,
          line: lineText(line) === null ? previous.line : line,
        },
  };
  for (const id of order.slice(0, order.indexOf(update.id))) {
    if (!id.startsWith("reader:")) next[id] = { state: "done" };
  }
  return next;
}

/**
 * Marks the item an install failure belongs to. Core checks the engine on the
 * model's row; a failure there leaves the downloaded model done. `installed`
 * says that every file is in place and only the engine check is left.
 */
export function failRows(
  rows: Readonly<Record<string, ItemProgress>>,
  installed: boolean,
): Record<string, ItemProgress> {
  const next = { ...rows };
  const active = Object.keys(rows).find((id) => rows[id].state === "active");
  if (active && !rows[active].line?.startsWith(ENGINE_CHECK_LINE)) {
    next[active] = { ...rows[active], state: "failed" };
  } else if (active || installed) {
    if (active) next[active] = { state: "done" };
    next.runtime = { state: "failed" };
  }
  return next;
}

/** Applies a recognition pack progress line to the reader's row. */
export function applyPackLine(row: ItemProgress, line: string): ItemProgress | null {
  const transfer = packTransfer(line);
  if (!transfer || row.state !== "active") return null;
  // A stall note keeps the last measured percentage on screen.
  const next = transfer.note ? { ...row.transfer, note: transfer.note } : transfer;
  return { ...row, transfer: next, percent: next.percent };
}

/** What a row says now; `bytes` sizes a reader download. */
export function progressText(item: ItemProgress, bytes = 0): string {
  if (item.state === "done") return t("Done");
  if (item.state === "skipped")
    return item.unavailable ? t("Unavailable on this PC. Translation still works.") : t("Skipped");
  if (item.state === "failed") return t("Failed");
  if (item.state === "waiting") return t("Waiting");
  if (item.transfer) return stallText(item.transfer) ?? transferText(bytes, item.transfer);
  return (item.line && lineText(item.line)) || t("Preparing…");
}

/** The pair `config.rs` starts with. Nobody chose it, so Setup does not offer it. */
const UNCHOSEN: LanguagePair = { sourceLanguage: "en-US", targetLanguage: "zh-CN" };

/**
 * The pair that first-time Setup shows. A stored pair that someone chose stays.
 * Otherwise the translation starts as the Windows display language when the app
 * can translate into it. The subtitle language is empty until it is picked;
 * `pickedSource` is the last one, when Setup was closed after it.
 */
export function preferDisplayLanguage<T extends LanguagePair>(
  stored: T,
  displayLanguages: readonly string[],
  pickedSource = "",
): T {
  // Without a catalog the pickers are off, so nothing could fill an empty side.
  if (
    !languages.length ||
    stored.sourceLanguage !== UNCHOSEN.sourceLanguage ||
    stored.targetLanguage !== UNCHOSEN.targetLanguage
  )
    return stored;
  const settings = sameLanguage(pickedSource, stored.sourceLanguage)
    ? stored
    : { ...stored, sourceLanguage: "" };
  for (const tag of displayLanguages) {
    const entry = resolveLanguage(tag) ?? resolveLanguage(tag.split("-")[0]);
    // Only a target the pickers offer: some registry targets are held back.
    if (!entry || !languages.some((choice) => sameLanguage(choice.value, entry.tag))) continue;
    if (sameLanguage(entry.tag, settings.sourceLanguage)) return settings;
    return applyLanguageSelection(settings, "target", entry.tag);
  }
  return settings;
}
