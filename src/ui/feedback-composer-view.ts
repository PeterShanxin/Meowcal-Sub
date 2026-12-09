import { html } from "lit";
import { t } from "../i18n";
import type { FeedbackDraft } from "./feedback-draft";
import type { FeedbackPreview } from "./feedback-model";
import type { DraftFile } from "./feedback-files";
import { removeImageReference } from "./feedback-references";
import { renderEditor } from "./feedback-editor";
import { renderAttachments } from "./feedback-attachments";
import { renderPreview } from "./feedback-review";

export function invalidFeedbackInput(draft: FeedbackDraft) {
  if (!draft.type) return { selector: "select", message: "Choose a type" };
  if (!draft.title.trim() || [...draft.title.trim()].length > 120 || /\p{Cc}/u.test(draft.title))
    return {
      selector: 'input[name="issue-title"]',
      message: "Enter a title of 1–120 characters without control characters.",
    };
  if (!draft.body.trim())
    return { selector: "textarea", message: "Describe what happened before sending." };
  if ([...draft.body.trim()].length > 10000)
    return { selector: "textarea", message: "Use at most 10,000 characters in the body." };
  return null;
}

export function renderFeedbackComposer(options: {
  d: FeedbackDraft;
  pane: string;
  preview: FeedbackPreview | null;
  locked: boolean;
  busy: boolean;
  posted: boolean;
  loading: boolean;
  logLevel: string;
  edited: () => void;
  add: (files: File[] | undefined, inline: boolean) => void;
  toggle: (file: DraftFile) => void;
  showError: (error: unknown) => void;
  open: (url: string) => void;
}) {
  const { d, preview, edited } = options;
  return html`<div class="feedback-columns" data-pane=${options.pane}>
    <fieldset
      class="feedback-fields"
      ?disabled=${options.locked}
      @input=${(event: Event) => (event.target as HTMLInputElement).setCustomValidity?.("")}
    >
      ${renderEditor(d, edited, options.add)}
      ${
        preview
          ? renderAttachments({
              busy: options.busy,
              posted: options.posted,
              files: d.files,
              preview,
              type: d.type,
              selected: d.selected,
              logLevel: options.logLevel,
              pick: () => options.add(undefined, false),
              toggle: options.toggle,
              remove: (file) => {
                d.remove(file);
                edited();
              },
              select: (id, checked) => {
                try {
                  d.select(id, checked);
                  edited();
                } catch (error) {
                  options.showError(error);
                }
              },
            })
          : html`<p role="status" class="feedback-muted">
              ${t(options.loading ? "Preparing local preview…" : "The local preview is unavailable. Reopen feedback in the Windows app.")}
            </p>`
      }
    </fieldset>
    ${renderPreview(
      d,
      d.basic ? (preview?.version ?? "") : "",
      (id, occurrence) => {
        d.body = removeImageReference(d.body, id, occurrence);
        edited();
      },
      options.open,
      options.locked,
    )}
  </div>`;
}
