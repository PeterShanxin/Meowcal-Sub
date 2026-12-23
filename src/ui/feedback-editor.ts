import { html } from "lit";
import { icon } from "./icons";
import { t } from "../i18n";
import { feedbackTypes, type FeedbackType } from "./feedback-model";

const tools = [
  ["Heading", "heading", "### ", "", ""],
  ["Bold", "bold", "**", "**", "B"],
  ["Italic", "italic", "_", "_", "I"],
  ["Quote", "quote", "> ", "", ""],
  ["Code", "code", "`", "`", ""],
  ["Link", "link", "[", "](https://)", "K"],
  ["Bulleted list", "list-bulleted", "- ", "", ""],
  ["Numbered list", "list-numbered", "1. ", "", ""],
  ["Task list", "list-task", "- [ ] ", "", ""],
] as const;

function toolLabel([label, , , , key]: (typeof tools)[number]) {
  return key ? `${t(label)} (Ctrl+${key})` : t(label);
}

function applyFormat(input: HTMLTextAreaElement, tool: (typeof tools)[number]) {
  let { selectionStart: start, selectionEnd: end } = input;
  const [label, , prefix, suffix] = tool;
  if (!suffix) {
    start = input.value.lastIndexOf("\n", start - 1) + 1;
    const next = input.value.indexOf("\n", end);
    end = next < 0 ? input.value.length : next;
  }
  const selected = input.value.slice(start, end);
  const value = suffix
    ? prefix + selected + suffix
    : selected
        .split("\n")
        .map((s, i) => (label === "Numbered list" ? `${i + 1}. ` : prefix) + s)
        .join("\n");
  if ([...input.value].length + [...value].length - [...selected].length > 10000) return;
  input.setRangeText(value, start, end, "end");
  input.focus();
  if (label === "Link" && selected)
    input.setSelectionRange(start + selected.length + 3, start + value.length - 1);
  else if (suffix)
    input.setSelectionRange(start + prefix.length, start + prefix.length + selected.length);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

/** The first field that keeps the draft from being posted. */
export function invalidField(v: { type: string; title: string; body: string }) {
  const [title, body] = [v.title.trim(), v.body.trim()];
  if (!v.type) return { field: "select", message: "Choose a type" };
  if (!title || [...title].length > 120 || /\p{Cc}/u.test(v.title))
    return {
      field: 'input[name="issue-title"]',
      message: "Enter a title of 1–120 characters without control characters.",
    };
  if (!body) return { field: "textarea", message: "Describe what happened before sending." };
  if ([...body].length > 10000)
    return { field: "textarea", message: "Use at most 10,000 characters in the body." };
  return null;
}

export function reportInvalid(form: HTMLElement, invalid: { field: string; message: string }) {
  const field = form.querySelector<HTMLInputElement>(invalid.field)!;
  field.setCustomValidity(t(invalid.message));
  field.reportValidity();
}

export function renderEditor(
  v: { type: FeedbackType | ""; title: string; body: string },
  edited: () => void,
  add: (files: File[], body: boolean) => void,
) {
  const hint = t("Paste or drop a screenshot to insert it at the cursor.");
  return html`<label class="field"
      ><span>${t("Feedback type")}</span>
      <select
        class="select"
        required
        .value=${v.type}
        @change=${(e: Event) => {
          v.type = (e.target as HTMLSelectElement).value as FeedbackType;
          edited();
        }}
      >
        <option value="" disabled hidden ?selected=${!v.type}>${t("Choose a type")}</option>
        ${Object.entries(feedbackTypes).map(([k, label]) => html`<option value=${k} ?selected=${v.type === k}>${t(label)}</option>`)}
      </select></label
    >
    <label class="field"
      ><span>${t("Issue title")}</span
      ><input
        name="issue-title"
        autocomplete="off"
        maxlength="240"
        class="feedback-title"
        required
        .value=${v.title}
        @input=${(e: Event) => {
          v.title = (e.target as HTMLInputElement).value;
          edited();
        }}
    /></label>
    <div class="field">
      <label for="feedback-body">${t("Body")}</label>
      <div class="feedback-editor">
        <div class="feedback-toolbar" role="toolbar" aria-label=${t("Markdown formatting")}>
          ${tools.map(
            (tool) =>
              html`<button
                type="button"
                aria-label=${toolLabel(tool)}
                title=${toolLabel(tool)}
                @mousedown=${(e: Event) => e.preventDefault()}
                @click=${(e: Event) => applyFormat((e.currentTarget as HTMLElement).closest(".feedback-editor")!.querySelector("textarea")!, tool)}
              >
                ${icon(tool[1])}
              </button>`,
          )}
        </div>
        <textarea
          id="feedback-body"
          autocomplete="off"
          maxlength="20000"
          rows="5"
          required
          title=${hint}
          aria-description=${hint}
          .value=${v.body}
          @keydown=${(e: KeyboardEvent) => {
            if (!e.ctrlKey || e.shiftKey || e.altKey) return;
            const tool = tools.find((item) => item[4] && item[4] === e.key.toUpperCase());
            if (tool) {
              e.preventDefault();
              applyFormat(e.currentTarget as HTMLTextAreaElement, tool);
            }
          }}
          @input=${(e: Event) => {
            v.body = (e.target as HTMLTextAreaElement).value;
            edited();
          }}
          @paste=${(e: ClipboardEvent) => {
            const images = Array.from(e.clipboardData?.files ?? []).filter((f) =>
              f.type.startsWith("image/"),
            );
            if (images.length) {
              e.preventDefault();
              add(images, true);
            }
          }}
          @drop=${(e: DragEvent) => {
            if (!e.dataTransfer?.files.length) return;
            e.preventDefault();
            e.stopPropagation();
            add(Array.from(e.dataTransfer.files), true);
          }}
        ></textarea>
      </div>
    </div>`;
}
