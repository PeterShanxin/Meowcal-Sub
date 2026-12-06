import { html, nothing } from "lit";
import { ifDefined } from "lit/directives/if-defined.js";
import { t } from "../i18n";
import { icon } from "./icons";
import { setupProgress } from "./setup-progress";
import "../styles/repair.css";

const groups = {
  files: "Translation files",
  acceleration: "Hardware acceleration",
  sample: "Translation test",
  recognition: "Text recognition",
} as const;
type Group = keyof typeof groups;
type Status = "Waiting" | "Checking" | "Checked" | "Skipped";
export interface RepairProgress {
  current: Exclude<Group, "recognition">;
  label: string;
  percent?: number;
  groups: Record<Group, Status>;
}

export function initialRepairProgress(): RepairProgress {
  return {
    current: "files",
    label: t("Checking local files…"),
    groups: {
      files: "Checking",
      acceleration: "Waiting",
      sample: "Waiting",
      recognition: "Checking",
    },
  };
}

const stages = {
  runtime: ["files", "Checking the translation runtime…"],
  model: ["files", "Verifying the translation model…"],
  restore: ["files", "Restoring translation files…"],
  acceleration: ["acceleration", "Checking hardware acceleration…"],
  restoreAcceleration: ["acceleration", "Restoring acceleration files…"],
  start: ["sample", "Starting the translation engine…"],
  sample: ["sample", "Translating a test subtitle…"],
  restart: ["sample", "Restarting the translation engine…"],
} as const;

export function updateRepairProgress(previous: RepairProgress, message: string): RepairProgress {
  const groups = { ...previous.groups };
  if (message === "Repair: ocrDone")
    return { ...previous, groups: { ...groups, recognition: "Checked" } };
  if (message === "Repair: coreDone") {
    for (const group of ["files", "acceleration", "sample"] as const) {
      groups[group] = groups[group] === "Waiting" ? "Skipped" : "Checked";
    }
    return { ...previous, groups, percent: undefined, label: t("Checking text recognition…") };
  }
  const stage = /^Repair: (\w+)(?: (\d{1,3})%)?$/.exec(message);
  if (stage && Object.hasOwn(stages, stage[1])) {
    const [current, label] = stages[stage[1] as keyof typeof stages];
    if (current !== previous.current) groups[previous.current] = "Checked";
    groups[current] = "Checking";
    return {
      current,
      groups,
      label: t(label),
      percent: stage[2] ? Math.min(100, Number(stage[2])) : undefined,
    };
  }
  if (message === "Automatic: starting")
    return { ...previous, percent: undefined, label: t("Starting the translation engine…") };
  const trial = /^Automatic trial: (\d+)\/(\d+)$/.exec(message);
  if (trial)
    return {
      ...previous,
      percent: undefined,
      label: t("Testing translation performance · option {part} of {total}", {
        part: trial[1],
        total: trial[2],
      }),
    };
  const label = setupProgress(message);
  if (!label) return previous;
  const measured = /: (\d{1,3})%/.exec(message);
  return { ...previous, label, percent: measured ? Number(measured[1]) : undefined };
}

export function renderRepairProgress(progress: RepairProgress, elapsed: number, showStages = true) {
  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;
  return html`<section class="repair-progress" aria-label=${t("Check progress")}>
    <div class="repair-phase">
      <strong role="status">${progress.label}</strong>
      <time aria-live="off">${t("Elapsed {time}", { time: clock })}</time>
    </div>
    <div class="repair-meter-row">
      <progress
        aria-label=${progress.label}
        max="100"
        value=${ifDefined(progress.percent)}
      ></progress>
      ${progress.percent !== undefined ? html`<span>${progress.percent}%</span>` : nothing}
    </div>
    ${
      showStages
        ? html`<ul class="repair-stages">
            ${(Object.keys(groups) as Group[]).map(
              (key) =>
                html` <li data-state=${progress.groups[key]}>
                  <span>${t(groups[key])}</span
                  ><span
                    >${progress.groups[key] === "Checking" ? icon("spinner", "spin") : progress.groups[key] === "Checked" ? icon("check-circle") : nothing}${t(progress.groups[key])}</span
                  >
                </li>`,
            )}
          </ul>`
        : nothing
    }
  </section>`;
}
