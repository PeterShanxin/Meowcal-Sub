import type { ItemId } from "./setup-plan";
import type { PackTransfer } from "./setup-progress";

/** What an install does, in order. `verify` and `try` belong to the model, `finish` to no item. */
export type Phase = ItemId | "verify" | "try" | "finish";

/** What a Core install line says. */
export interface CoreStep {
  phase: Phase;
  /** The item that the line is about. */
  item: ItemId;
  /** How much of the phase is done, from 0 to 1. */
  part?: number;
  transfer?: PackTransfer;
  /** Snapdragon acceleration could not be installed; translation still works. */
  unavailable?: true;
}

const itemOf = { Runtime: "runtime", Model: "model", Acceleration: "acceleration" } as const;
type Download = keyof typeof itemOf;

const notes: ReadonlyArray<[RegExp, PackTransfer["note"]]> = [
  [/^(Runtime|Model|Acceleration) download waiting for data\.$/, "waiting"],
  [/^(Runtime|Model|Acceleration) download reconnecting\.$/, "reconnecting"],
  [/^(Runtime|Model|Acceleration) download trying another source\.$/, "backup"],
];

function measured(line: string): CoreStep | null {
  const match =
    /^(Runtime|Model|Acceleration)(?: (\d+)\/(\d+))?: (\d{1,3})%(?: \(ETA: ([1-9]\d{0,4})s\))?(?: \[bytes:(\d+)\])?$/.exec(
      line,
    );
  if (!match) return null;
  const phase = itemOf[match[1] as Download];
  const files = Math.max(1, Number(match[3] ?? 1));
  const file = Math.min(files, Math.max(1, Number(match[2] ?? 1)));
  const ofFile = Math.min(100, Number(match[4]));
  const percent = Math.round(((file - 1) * 100 + ofFile) / files);
  const transfer: PackTransfer = { percent };
  if (files > 1) transfer.file = { part: file, total: files, percent: ofFile };
  // The estimate covers one file, so it says nothing about the files after it.
  if (match[5] && file === files) transfer.etaSeconds = Number(match[5]);
  if (match[6] && files === 1) transfer.bytes = Number(match[6]);
  return { phase, item: phase, part: percent / 100, transfer };
}

const steps: ReadonlyArray<[RegExp, CoreStep]> = [
  [
    /^(?:Checking Windows,|Preparing the bundled translation runtime|Downloading the translation runtime|Installing or repairing the translation runtime)/,
    { phase: "runtime", item: "runtime" },
  ],
  [/^Translation runtime verified\.$/, { phase: "runtime", item: "runtime", part: 1 }],
  [/^HY-MT model already downloaded\.$/, { phase: "verify", item: "model", part: 1 }],
  [/^Downloading Tencent HY-MT/, { phase: "model", item: "model" }],
  [/^Verifying the HY-MT model/, { phase: "verify", item: "model" }],
  [/^Warming up and checking/, { phase: "try", item: "model" }],
  [/^Local Translation Engine verified\.$/, { phase: "try", item: "model", part: 1 }],
  [
    /Snapdragon acceleration is unavailable\.$/,
    { phase: "acceleration", item: "acceleration", part: 1, unavailable: true },
  ],
  [/^Downloading the optional Snapdragon/, { phase: "acceleration", item: "acceleration" }],
  [/^Checking Automatic/, { phase: "speed", item: "speed" }],
];

/** The two numbers of Core's "Automatic trial: 1/2", or null for another line. */
export function speedTrial(line: string): { part: number; total: number } | null {
  const trial = /^Automatic trial: (\d+)\/(\d+)$/.exec(line);
  return trial && { part: Number(trial[1]), total: Number(trial[2]) };
}

/** Reads a line that Core sends during an install, or returns null for any other. */
export function coreStep(line: string): CoreStep | null {
  const trial = speedTrial(line);
  if (trial) return { phase: "speed", item: "speed", part: (trial.part - 1) / trial.total };
  for (const [pattern, note] of notes) {
    const phase = itemOf[pattern.exec(line)?.[1] as Download];
    if (phase) return { phase, item: phase, transfer: { note } };
  }
  return measured(line) ?? steps.find(([pattern]) => pattern.test(line))?.[1] ?? null;
}

/** Core reports percentages only for the measured stages of offline repair. */
export function repairStep(line: string) {
  const stage = /^Repair: (\w+)(?: (\d{1,3})%)?$/.exec(line);
  return (
    stage && { name: stage[1], percent: stage[2] ? Math.min(100, Number(stage[2])) : undefined }
  );
}
