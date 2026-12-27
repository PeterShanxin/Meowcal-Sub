import { t } from "../i18n";
import type { CoreStep, Phase } from "./setup-lines";
import type { SetupItem } from "./setup-plan";
import type { PackTransfer } from "./setup-progress";
import { stallText } from "./recognition-packs";

/** Where the whole install is. The one bar of the Install step shows it. */
export interface Overall {
  phase: Phase | null;
  percent: number;
  /** The download of this phase has stopped for a moment. */
  note?: PackTransfer["note"];
}

export const notStarted: Overall = { phase: null, percent: 0 };

/** Percent of the bar for the work that has no size. The downloads share the rest by size. */
const WORK: Partial<Record<Phase, number>> = {
  runtime: 3,
  verify: 4,
  try: 6,
  speed: 12,
  finish: 5,
};

/** Each phase of this install and the share of the bar it takes, in the order Core works. */
function shares(items: readonly SetupItem[]): Array<[Phase, number]> {
  const phases = items.flatMap<Phase>(({ id }) => (id === "model" ? [id, "verify", "try"] : id));
  const size = new Map<Phase, number>(items.map(({ id, bytes }) => [id, bytes]));
  const work = [...phases, "finish" as const].map(
    (phase) => [phase, WORK[phase] ?? 0] as [Phase, number],
  );
  const left = 100 - work.reduce((sum, [, share]) => sum + share, 0);
  const total = items.reduce((sum, { bytes }) => sum + bytes, 0) || 1;
  return work.map(([phase, share]) => [phase, share + (left * (size.get(phase) ?? 0)) / total]);
}

/**
 * Moves the bar to a step. A measured download sets it exactly, also when a file
 * starts again. Any other step only moves it forward, so a retry goes on from
 * where it stopped. The bar never says 100 while Setup still works. A step that
 * the plan does not have keeps the bar where it is.
 */
export function advance(
  previous: Overall,
  items: readonly SetupItem[],
  { phase, part = 0, transfer }: Pick<CoreStep, "phase" | "part" | "transfer">,
): Overall {
  const note = transfer?.note;
  let start = 0;
  for (const [id, share] of shares(items)) {
    if (id === phase) {
      const at = Math.min(99, Math.floor(start + share * part));
      const exact = transfer?.percent !== undefined;
      return { phase, percent: exact ? at : Math.max(previous.percent, at), note };
    }
    start += share;
  }
  return { ...previous, phase, note };
}

/** What Setup does now, in plain words. */
export function overallText({ phase, note }: Overall): string {
  if (note) return stallText({ note }) ?? "";
  if (phase?.startsWith("reader:")) return t("Downloading subtitle reader…");
  switch (phase) {
    case "runtime":
      return t("Preparing the translation engine…");
    case "model":
      return t("Downloading the AI translation model…");
    case "verify":
      return t("Checking the downloaded file…");
    case "try":
      return t("Running a test translation…");
    case "acceleration":
      return t("Downloading acceleration…");
    case "speed":
      return t("Finding the fastest way to translate on this PC…");
    case "finish":
      return t("Running final checks…");
    default:
      return t("Checking this PC…");
  }
}
