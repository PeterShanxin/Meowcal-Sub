import { html, nothing, type TemplateResult } from "lit";
import { icon } from "./icons";

export function switchRow(
  title: string,
  detail: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
  hint?: string,
  disabled = false,
  tag?: string,
): TemplateResult {
  return html`
    <label class="list-row">
      <span
        ><strong
          >${title}${tag ? html`<span class="title-tag">${tag}</span>` : nothing}${hint ? html` <span class="info-hint" tabindex="0" role="img" aria-label=${hint} title=${hint}>${icon("info")}</span>` : nothing}</strong
        ><small>${detail}</small></span
      >
      <input
        class="switch"
        type="checkbox"
        role="switch"
        .checked=${checked}
        ?disabled=${disabled}
        @change=${(event: Event) => onChange((event.target as HTMLInputElement).checked)}
      />
    </label>
  `;
}
