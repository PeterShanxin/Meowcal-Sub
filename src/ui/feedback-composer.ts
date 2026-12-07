import { html, nothing } from "lit";
import { t } from "../i18n";
import { feedbackImageFromPaste, renderFeedbackImage } from "./feedback-image";
import { materialAdvice, renderDiagnostics, renderMaterials } from "./feedback-materials";
import type { FeedbackPreview, FeedbackType } from "./feedback-model";
import { icon } from "./icons";

type ImageActions = { attach(file: File): void; remove(): void };
interface Description extends ImageActions {
  value: string;
  publicImage: string;
  allowPaste: boolean;
  edit(value: string): void;
}
export function renderFeedbackDescription(view: Description) {
  return html`<label class="field">
      <span>${t(view.allowPaste ? "Public description" : "Description")}</span>
      <textarea
        rows="2"
        maxlength="4000"
        required
        placeholder=${t("What were you trying to do? What happened instead?")}
        .value=${view.value}
        aria-describedby=${view.allowPaste ? "feedback-public-paste-hint" : nothing}
        @paste=${(event: ClipboardEvent) => {
          if (!view.allowPaste) return;
          const image = feedbackImageFromPaste(event);
          if (image) view.attach(image);
        }}
        @input=${(event: Event) => {
          const input = event.target as HTMLTextAreaElement;
          input.setCustomValidity("");
          view.edit(input.value);
        }}
      ></textarea>
    </label>
    ${
      view.allowPaste
        ? html`<p id="feedback-public-paste-hint" class="feedback-muted feedback-paste-hint">
              ${t("Paste a screenshot here to include it in the public GitHub issue.")}
            </p>
            ${
              view.publicImage
                ? html`<div class="feedback-pasted-image">
                    <img src=${view.publicImage} alt=${t("Public image preview")} />
                    <span>${t("Public on GitHub")}</span>
                    <button type="button" class="secondary-button compact" @click=${view.remove}>
                      ${t("Remove image")}
                    </button>
                  </div>`
                : nothing
            }`
        : nothing
    }`;
}

interface PrivateMaterials extends ImageActions {
  preview: FeedbackPreview;
  type: FeedbackType | "";
  logLevel: string;
  image: string;
  busy: boolean;
  expanded: boolean;
  selected: ReadonlySet<string>;
  changeExpanded(expanded: boolean): void;
  changeMaterial(id: string, checked: boolean): void;
}
export function renderPrivateMaterials(view: PrivateMaterials) {
  const advice = materialAdvice(view.preview.materials, view.type, view.logLevel);
  const content = html`
    ${renderFeedbackImage(view.image, view.busy, view.attach, view.remove)}
    ${
      view.preview.materials.length
        ? html`<div class="feedback-material-picker">
            <label>
              <span>${t("Attach encrypted troubleshooting materials")}</span>
              <input
                role="switch"
                type="checkbox"
                class="switch"
                .checked=${view.expanded}
                @change=${(event: Event) => view.changeExpanded((event.target as HTMLInputElement).checked)}
              />
            </label>
            ${advice}
            ${
              view.expanded
                ? html`<div class="feedback-material-options">
                    ${renderDiagnostics(view.preview, view.logLevel)}
                    ${renderMaterials(view.preview.materials, view.type, view.selected, view.changeMaterial)}
                  </div>`
                : nothing
            }
          </div>`
        : advice
    }
  `;
  return view.preview.mayPublishImage
    ? html`<details class="feedback-private-options">
        <summary>${icon("shield")} ${t("Attach private materials")}</summary>
        <div
          class="feedback-private-content"
          @paste=${(event: ClipboardEvent) => {
            if (view.busy) return;
            const image = feedbackImageFromPaste(event);
            if (image) view.attach(image);
          }}
        >
          ${content}
        </div>
      </details>`
    : content;
}
