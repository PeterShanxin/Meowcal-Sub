import { getLocale, t } from "../i18n";
import { html, nothing, type TemplateResult } from "lit";
import { icon } from "./icons";
import {
  builtInSubtitleLanguages,
  formatBytes,
  included,
  totalBytes,
  progressText,
  type ItemProgress,
  type SetupItem,
} from "./setup-plan";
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

function builtInReaders() {
  const names = builtInSubtitleLanguages();
  if (!names.length) return nothing;
  return html`<li class="setup-built-in">
    <details>
      <summary class="setup-item">
        ${icon("chevron-right", "setup-item-mark")}
        <strong class="setup-item-text"
          >${t("Built-in subtitle languages ({count})", { count: names.length })}</strong
        >
        <span class="setup-item-size">${t("No download needed")}</span>
      </summary>
      <p>${new Intl.ListFormat(getLocale()).format(names)}</p>
    </details>
  </li>`;
}

function readerChoices(readers: readonly SetupItem[], view: SetupView, actions: SetupActions) {
  const selected = readers.filter(included);
  const ids = readers.flatMap((item) => (item.reader ? [item.reader.id] : []));
  const summary =
    selected.length === 0
      ? ""
      : selected.length === 1
        ? selected[0].detail
        : t("{count} packs selected", { count: selected.length });
  return html`<li class="setup-readers">
    <div class="setup-item">
      <button
        class="setup-readers-toggle"
        type="button"
        aria-expanded=${String(view.readersOpen)}
        aria-controls="setup-reader-options"
        @click=${actions.toggleReaders}
      >
        ${icon(view.readersOpen ? "chevron-down" : "chevron-right", "setup-item-mark")}
        <span class="setup-item-text">
          <strong>${t("Extra subtitle packs (optional)")}</strong>
          ${view.readersOpen || !summary ? nothing : html`<small>${summary}</small>`}
        </span>
      </button>
      <label class="setup-item-choice">
        <input
          type="checkbox"
          .checked=${selected.length === readers.length}
          .indeterminate=${selected.length > 0 && selected.length < readers.length}
          @change=${(event: Event) =>
            actions.selectReaders(ids, (event.target as HTMLInputElement).checked)}
        />${t("Select all")}
      </label>
      <span class="setup-item-size" aria-live="polite">${formatBytes(totalBytes(selected))}</span>
    </div>
    <ul id="setup-reader-options" ?hidden=${!view.readersOpen}>
      ${readers.map(
        ({ reader, detail, bytes }) =>
          reader &&
          html`<li>
            <label class="setup-item-choice">
              <input
                type="checkbox"
                .checked=${reader.selected}
                @change=${(event: Event) =>
                  actions.selectReaders([reader.id], (event.target as HTMLInputElement).checked)}
              />${detail}
            </label>
            <span class="setup-item-size">${formatBytes(bytes)}</span>
          </li>`,
      )}
    </ul>
  </li>`;
}

export function downloadList(view: SetupView, actions: SetupActions): TemplateResult {
  const readers = view.items.filter((item) => item.reader);
  return html`
    ${view.items
      .filter((item) => !item.reader)
      .map(
        (item) =>
          html`<li class="setup-item" data-item=${item.id}>
            ${icon("check", "setup-item-mark")}${itemText(item, item.detail && html`<small>${item.detail}</small>`)}
            <span class="setup-item-size">${sizeLabel(item)}</span>
          </li>`,
      )}
    ${builtInReaders()} ${readers.length ? readerChoices(readers, view, actions) : nothing}
  `;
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
  const failedReader = item.reader && row.state === "failed" && !view.working;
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
            <button class="quiet-button" type="button" @click=${() => actions.skipReader(item.id)}>
              ${t("Skip")}
            </button>
          </span>`
        : html`<span class="setup-item-size">${sizeLabel(item)}</span>`
    }
  </li>`;
}
