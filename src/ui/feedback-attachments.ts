import { live } from "lit/directives/live.js";
import { html, nothing, noChange } from "lit";
import { t } from "../i18n";
import { icon } from "./icons";
import { fileSize, type DraftFile } from "./feedback-files";
import { materialAdvice, renderDiagnostics, renderMaterials } from "./feedback-materials";
import type { FeedbackPreview, FeedbackType } from "./feedback-model";

interface Attachments {
  busy: boolean;
  posted: boolean;
  files: DraftFile[];
  preview: FeedbackPreview;
  type: FeedbackType | "";
  selected: Set<string>;
  logLevel: string;
  pick(): void;
  toggle(f: DraftFile): void;
  remove(f: DraftFile): void;
  select(id: string, checked: boolean): void;
}

export function renderAttachments(v: Attachments) {
  return html`<section class="feedback-attachments" aria-label=${t("Attachments")}>
    <header>
      <h3>${t("Attachments")}</h3>
      ${
        v.posted
          ? nothing
          : html`<button class="secondary-button compact" type="button" @click=${v.pick}>
              ${t("Add attachment")}
            </button>`
      }
    </header>
    ${v.files
      .filter((f) => !f.inline)
      .map(
        (f) =>
          html`<div class="feedback-file">
            <span class="feedback-file-info"
              ><strong>${f.encrypted ? f.original.name : f.publicFile!.name}</strong>
              <small
                >${fileSize((f.encrypted ? f.original : f.publicFile!).size)}${f.encrypted ? nothing : html` · ${t("Public (anyone can download)")}`}</small
              ></span
            >
            ${
              v.posted
                ? f.encrypted
                  ? html`<small>${t("Encrypted")}</small>`
                  : nothing
                : html`<label
                      >${t("Encrypt")}
                      <input
                        class="switch"
                        role="switch"
                        type="checkbox"
                        .checked=${v.busy ? noChange : live(f.encrypted)}
                        @change=${() => v.toggle(f)}
                    /></label>
                    <button
                      class="toast-dismiss"
                      type="button"
                      aria-label=${t("Remove {name}", { name: f.original.name })}
                      @click=${() => v.remove(f)}
                    >
                      ${icon("close")}
                    </button>`
            }
          </div>`,
      )}
    ${
      v.preview.materials.length
        ? html`<details class="feedback-suggestions">
            <summary>${t("Suggested diagnostics")}</summary>
            ${renderMaterials(v.preview.materials, v.type, v.selected, v.select)}${renderDiagnostics(v.preview, v.logLevel)}
          </details>`
        : nothing
    }
    ${materialAdvice(v.preview.materials, v.type, v.logLevel)}
  </section>`;
}
