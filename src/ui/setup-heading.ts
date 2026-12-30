import { html, nothing, type TemplateResult } from "lit";
import "./home-art";

export function heading(title: string, lead?: string): TemplateResult {
  return html`<h1 tabindex="-1">${title}</h1>
    ${lead ? html`<p class="wizard-lead">${lead}</p>` : nothing}`;
}

/** Shown while Setup wears Sketch, as wizard-art.css says. */
export function drawing(name: string): TemplateResult {
  return html`<meowcal-art name=${name} aria-hidden="true"></meowcal-art>`;
}
