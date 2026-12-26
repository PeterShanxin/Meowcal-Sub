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
import { transferText } from "./recognition-packs";
import { coreStep, speedTrial } from "./setup-lines";
import { packTransfer, type PackTransfer } from "./setup-progress";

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

export type ItemId = "runtime" | "model" | "acceleration" | "speed" | `reader:${string}`;
export type ItemState = "waiting" | "active" | "done" | "failed" | "skipped";

export interface SetupItem {
  id: ItemId;
  name: string;
  /** What the item is for. */
  detail: string;
  /** Bytes this item downloads; 0 when nothing is downloaded. */
  bytes: number;
  /** Size known only roughly because this Core does not report it. */
  approximate?: boolean;
  reader?: { id: string; selected: boolean };
}

export interface ItemProgress {
  state: ItemState;
  /** Core's latest line for this item; shown in the current UI language. */
  line?: string;
  /** Snapdragon acceleration could not be installed; translation still works. */
  unavailable?: boolean;
  /** How much of the item's download has arrived. */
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
    detail: t("Runs the AI on this PC"),
    bytes: bundled ? 0 : (downloads?.runtimeBytes ?? 0),
  });
  items.push({
    id: "model",
    name: t("AI translation model"),
    detail: t("Translates subtitles into your language"),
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

/**
 * What the Install step works through, in Core's order. Core compares speeds after
 * its own downloads and before any reader. That is work, so it has no size.
 */
export function installItems(plan: readonly SetupItem[]): SetupItem[] {
  const items = plan.filter(included);
  return [
    ...items.filter(({ reader }) => !reader),
    { id: "speed", name: t("Speed test on this PC"), detail: "", bytes: 0 },
    ...items.filter(({ reader }) => reader),
  ];
}

export function totalBytes(items: readonly SetupItem[]): number {
  return items.filter(included).reduce((sum, item) => sum + item.bytes, 0);
}

const ENGINE_CHECK_LINE = "Warming up and checking";

/**
 * Applies a Core line to the rows. A later step completes required items, but
 * Core can start the speed test without acceleration. A retry starts again
 * from the first item, so a later one that had started waits for its turn.
 */
export function applyLine(
  rows: Readonly<Record<string, ItemProgress>>,
  order: readonly ItemId[],
  line: string,
): Record<string, ItemProgress> | null {
  const step = coreStep(line);
  if (!step || !(step.item in rows)) return null;
  const { item, transfer, unavailable } = step;
  const next: Record<string, ItemProgress> = { ...rows };
  for (const id of order.slice(0, order.indexOf(item))) {
    if (id.startsWith("reader:") || rows[id].state === "skipped") continue;
    // With no transfer, wait for the install result to distinguish reuse from a skip.
    if (id === "acceleration" && !rows[id].transfer) continue;
    next[id] = { state: finished(id, rows[id]) ? "done" : "skipped" };
  }
  for (const id of order.slice(order.indexOf(item) + 1))
    if (rows[id].state === "active" || id === "acceleration") next[id] = { state: "waiting" };
  next[item] = unavailable
    ? { state: "skipped", unavailable }
    : { state: "active", line, transfer: transfer && keepAmount(rows[item].transfer, transfer) };
  return next;
}

/** A stall note keeps the amount that was last measured. */
function keepAmount(previous: PackTransfer | undefined, next: PackTransfer): PackTransfer {
  return next.note ? { ...previous, etaSeconds: undefined, note: next.note } : next;
}

/** Core can leave out acceleration and the speed test, for example when memory is short. */
function finished(id: ItemId, { state, line, transfer }: ItemProgress): boolean {
  if (state === "done") return true;
  if (id === "acceleration") return transfer?.percent === 100;
  return id !== "speed" || Boolean(speedTrial(line ?? ""));
}

/** Core is ready: nothing but the readers is left to install. */
export function finishRequired(
  rows: Readonly<Record<string, ItemProgress>>,
  items: readonly SetupItem[],
  accelerationBytes: number | null,
): Record<string, ItemProgress> {
  const next = { ...rows };
  for (const { id, reader } of items) {
    if (reader || rows[id]?.unavailable) continue;
    const done = id === "acceleration" ? accelerationBytes === 0 : finished(id, rows[id]);
    next[id] = { state: done ? "done" : "skipped" };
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
  return { ...row, transfer: keepAmount(row.transfer, transfer) };
}

/**
 * What a row says now. `bytes` sizes a download. The bar above the rows names
 * the current step, so an active row adds only what the bar cannot say.
 */
export function progressText(item: ItemProgress, bytes = 0): string {
  if (item.state === "done") return t("Done");
  if (item.state === "skipped")
    return item.unavailable ? t("Unavailable on this PC. Translation still works.") : t("Skipped");
  if (item.state === "failed") return t("Failed");
  if (item.state === "waiting") return t("Waiting");
  if (item.transfer) return transferText(bytes, item.transfer);
  const trial = speedTrial(item.line ?? "");
  return trial && trial.total > 1
    ? t(
        "Testing option {part} of {total}. The fastest one keeps the translation in step with the video.",
        trial,
      )
    : "";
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
