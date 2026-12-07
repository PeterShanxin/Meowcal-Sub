import { html, nothing } from "lit";
import { t } from "../i18n";
import {
  feedbackRepository,
  feedbackSourceLabel,
  type FeedbackMaterial,
  type FeedbackPreview,
  type FeedbackType,
} from "./feedback-model";

import { icon } from "./icons";

const stages: Record<string, string> = {
  capture: "Capture",
  ocr: "Text recognition",
  translation: "Translation",
  overlay: "Subtitle overlay",
  engine: "Translation engine",
  app: "Application",
};
const statuses: Record<string, string> = {
  running: "In progress",
  ok: "Completed",
  failed: "Failed",
  empty: "No result",
  skipped: "Skipped",
  sent: "Sent to overlay",
};
const advice: Partial<Record<FeedbackType, string>> = {
  translation: "The original line and its translation help us check the wording.",
  ocr: "The captured region and recognized text help us check which characters were missed.",
  subtitles: "Logs near the missing subtitle can help locate the interruption.",
  error: "Logs from the time of the error can help locate the failure.",
};
const recommendations: Partial<Record<FeedbackType, readonly string[]>> = {
  translation: ["translation"],
  ocr: ["screenshot", "ocr"],
  subtitles: ["log"],
  error: ["log"],
};

export function renderDiagnostics(preview: FeedbackPreview, logLevel: string) {
  return html`<details class="feedback-diagnostics" ?open=${!preview.stages.length}>
    <summary>${t("Diagnostic details")}</summary>
    <dl>
      <div>
        <dt>${t("App version")}</dt>
        <dd>${preview.version}</dd>
      </div>
      ${preview.stages.map(
        (stage) =>
          html`<div>
            <dt>${t(stages[stage.stage] ?? stage.stage)}</dt>
            <dd>
              ${t(statuses[stage.status] ?? stage.status)}
              ${stage.elapsedMs === null ? nothing : t("{time} ms", { time: stage.elapsedMs })}
              ${stage.code ? html`<code>${stage.code}</code>` : nothing}
            </dd>
          </div>`,
      )}
    </dl>
    ${!preview.stages.length ? html`<p>${t(logLevel === "off" ? "Logging is off. Send a description now, or choose Basic in Settings and reproduce the issue." : "No session diagnostics are available. You can still send a description.")}</p>` : nothing}
  </details>`;
}

export function materialAdvice(
  materials: FeedbackMaterial[],
  type: FeedbackType | "",
  logLevel: string,
) {
  if (!type) return nothing;
  let message = advice[type];
  if (!materials.some((item) => recommendations[type]?.includes(item.kind))) {
    if (logLevel === "verbose" || (type !== "translation" && type !== "ocr")) return nothing;
    message =
      type === "translation"
        ? "To include the original line and translation, choose Verbose logging in Settings and reproduce the issue. You can also send this report now."
        : "To include the captured region and recognized text, choose Verbose logging in Settings and reproduce the issue. You can also send this report now.";
  }
  return message ? html`<p class="feedback-advice">${t(message)}</p>` : nothing;
}

export function renderMaterials(
  materials: FeedbackMaterial[],
  type: FeedbackType | "",
  selected: ReadonlySet<string>,
  onChange: (id: string, checked: boolean) => void,
) {
  const kinds = type ? (recommendations[type] ?? []) : [];
  const recommended = (item: FeedbackMaterial) => kinds.includes(item.kind);
  const sorted = [...materials].sort((a, b) => Number(recommended(b)) - Number(recommended(a)));
  return html`<div class="feedback-materials">
    ${sorted.map(
      (item) =>
        html`<div class="feedback-material">
          <label
            ><input
              type="checkbox"
              .checked=${selected.has(item.id)}
              @change=${(event: Event) => onChange(item.id, (event.target as HTMLInputElement).checked)}
            /><span>${t(item.label)}</span></label
          >
          ${item.text ? html`<pre>${item.text}</pre>` : nothing}
          ${item.imageDataUrl?.startsWith("data:image/png;base64,") ? html`<img src=${item.imageDataUrl} alt=${t("Captured region preview")} />` : nothing}
        </div>`,
    )}
  </div>`;
}

export function renderFeedbackReview(
  preview: FeedbackPreview,
  title: string,
  description: string,
  includeBasic: boolean,
  selected: ReadonlySet<string>,
  hasImage: boolean,
  publicImage = "",
) {
  return html`
    <section class="feedback-review-panel" aria-labelledby="feedback-public-preview">
      <h3 id="feedback-public-preview" tabindex="-1">${t("Public on GitHub")}</h3>
      <p class="feedback-muted">
        ${t("Anyone can read this title and description. Do not include personal information.")}
      </p>
      <article class="feedback-issue-preview" aria-labelledby="feedback-issue-title">
        <div class="feedback-issue-heading">
          <span class="feedback-issue-repo">${feedbackRepository.replace("/", " / ")}</span>
          <h4 id="feedback-issue-title">${title.trim()}</h4>
        </div>
        <div class="feedback-issue-comment">
          <div class="feedback-issue-byline">
            <span>${t("Issue body")}</span>
            <span class="feedback-issue-label">${feedbackSourceLabel}</span>
          </div>
          <div class="feedback-issue-body">
            <p class="feedback-public-description">${description.trim()}</p>
            ${publicImage ? html`<img class="feedback-issue-image" src=${publicImage} alt=${t("Public image preview")} />` : nothing}
            ${includeBasic ? html`<p class="feedback-muted">${t("App version: {version} · Windows", { version: preview.version })}</p>` : nothing}
            ${selected.size || hasImage ? html`<p class="feedback-issue-archive">${t("Encrypted diagnostics (maintainers only)")}</p>` : nothing}
          </div>
        </div>
      </article>
    </section>
    ${
      !preview.mayPublishImage || selected.size || hasImage
        ? html`<section class="feedback-review-panel" aria-labelledby="feedback-private-preview">
            <h3 id="feedback-private-preview">
              ${icon("shield")} ${t("Encrypted for maintainers only")}
            </h3>
            ${
              selected.size || hasImage
                ? html`<ul>
                    ${hasImage ? html`<li>${t("Attached image")}</li>` : nothing}
                    ${preview.materials.filter((item) => selected.has(item.id)).map((item) => html`<li>${t(item.label)}</li>`)}
                  </ul>`
                : html`<p class="feedback-muted">${t("No private attachments selected.")}</p>`
            }
          </section>`
        : nothing
    }
  `;
}

export function renderFeedbackReceipt(
  issue: number,
  url: string,
  copyState: string,
  setCopyState: (state: string) => void,
) {
  return html`<section class="feedback-receipt" role="status">
    ${icon("check-circle")}
    <h3 id="feedback-ticket" tabindex="-1">
      ${t("Feedback received · Ticket #{number}", { number: issue })}
    </h3>
    <a href=${url} target="_blank" rel="noopener noreferrer">${t("View progress")} ↗</a>
    <button
      class="secondary-button compact"
      type="button"
      @click=${async (event: Event) => {
        const button = event.currentTarget as HTMLButtonElement;
        let message = "Link copied";
        try {
          await navigator.clipboard.writeText(url);
        } catch {
          message = "Could not copy the link. Use View progress.";
        }
        if (button.isConnected) setCopyState(message);
      }}
    >
      ${t("Copy link")}
    </button>
    <span aria-live="polite">${copyState ? t(copyState) : nothing}</span>
  </section>`;
}
