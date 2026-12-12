import { t } from "../i18n";
import { html, nothing, type TemplateResult } from "lit";
import { icon } from "./icons";
import { formatBytes, progressText, type ItemProgress, type SetupItem } from "./setup-plan";
import type { SetupActions, SetupView } from "./setup-steps";

function sizeLabel(item: SetupItem): string {
  if (!item.bytes) return t("Included");
  return item.approximate
    ? t("About {size}", { size: formatBytes(item.bytes) })
    : formatBytes(item.bytes);
}

function itemText(item: SetupItem, detail: TemplateResult | string) {
  return html`<span class="setup-item-text"><strong>${item.name}</strong>${detail}</span>`;
}

/** A row of the Downloads step: an item, why it is there, and its size. */
export function downloadRow(
  item: SetupItem,
  view: SetupView,
  actions: SetupActions,
): TemplateResult {
  const included = !view.skipped.has(item.id);
  const text = itemText(item, html`<small>${item.detail}</small>`);
  return html`<li class="setup-item" data-item=${item.id}>
    ${
      item.required
        ? html`${icon("check", "setup-item-mark")}${text}`
        : html`<label class="setup-item-choice">
            <input
              type="checkbox"
              .checked=${included}
              @change=${(event: Event) =>
                actions.toggleItem(item.id, (event.target as HTMLInputElement).checked)}
            />${text}
          </label>`
    }
    <span class="setup-item-size">${sizeLabel(item)}</span>
  </li>`;
}

const marks: Record<ItemProgress["state"], Parameters<typeof icon>[0]> = {
  waiting: "ring",
  active: "spinner",
  done: "check",
  failed: "alert",
  skipped: "ring",
};

function progressBar(item: SetupItem, row: ItemProgress) {
  return row.percent === undefined
    ? html`<progress class="setup-progress" aria-label=${item.name}></progress>`
    : html`<progress
        class="setup-progress"
        aria-label=${item.name}
        max="100"
        .value=${row.percent}
      ></progress>`;
}

/** A row of the Install step: the item and how far along it is. */
export function installRow(
  item: SetupItem,
  row: ItemProgress,
  view: SetupView,
  actions: SetupActions,
) {
  const failedReader = item.id === "reader" && row.state === "failed" && !view.working;
  const detail = html`<small role=${row.state === "active" ? "status" : nothing}
      >${progressText(row, item.bytes)}</small
    >
    ${row.state === "active" ? progressBar(item, row) : nothing}`;
  return html`<li class="setup-item" data-item=${item.id} data-state=${row.state}>
    ${icon(marks[row.state], `setup-item-mark${row.state === "active" ? " spin" : ""}`)}
    ${itemText(item, detail)}
    ${
      failedReader
        ? html`<span class="setup-item-actions">
            <button class="secondary-button" type="button" @click=${actions.retry}>
              ${t("Retry")}
            </button>
            <button class="quiet-button" type="button" @click=${actions.skipReader}>
              ${t("Skip")}
            </button>
          </span>`
        : html`<span class="setup-item-size">${sizeLabel(item)}</span>`
    }
  </li>`;
}
