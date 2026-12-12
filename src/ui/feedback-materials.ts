import { live } from "lit/directives/live.js";
import { html, nothing } from "lit";
import { t } from "../i18n";
import type { FeedbackMaterial, FeedbackPreview, FeedbackType } from "./feedback-model";
import { renderRuntimeRecord } from "./feedback-runtime";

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
          <div class="feedback-file">
            <label
              ><input
                type="checkbox"
                .checked=${live(selected.has(item.id))}
                @change=${(event: Event) => onChange(item.id, (event.target as HTMLInputElement).checked)}
              /><span>${t(item.label)}</span></label
            >
            <small class="feedback-material-lock">${t("Always encrypted")}</small>
          </div>
          ${
            item.runtime
              ? html`<p class="feedback-runtime-note">
                    ${t("Codes and numbers only. It has no subtitles, screenshots or file paths. Clear the box to leave it out.")}
                  </p>
                  ${renderRuntimeRecord(item.runtime)}`
              : nothing
          }
          ${item.text ? html`<pre>${item.text}</pre>` : nothing}
          ${item.imageDataUrl?.startsWith("data:image/png;base64,") ? html`<img src=${item.imageDataUrl} alt=${t("Captured region preview")} />` : nothing}
        </div>`,
    )}
  </div>`;
}
