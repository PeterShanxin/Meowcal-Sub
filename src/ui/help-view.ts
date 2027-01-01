import { html, type TemplateResult } from "lit";
import { t } from "../i18n";
import type { TourName } from "./feature-tour-state";

const guides: readonly { tour: TourName; title: string; detail: string }[] = [
  {
    tour: "areas",
    title: "Several subtitle areas",
    detail: "Add areas, show translations together, move or remove them",
  },
  {
    tour: "find",
    title: "Finding subtitles automatically",
    detail: "Meowcal finds the subtitles on your screen and translates them",
  },
];

function watch(event: Event, tour: TourName): void {
  const origin = event.currentTarget as Element;
  origin.dispatchEvent(new CustomEvent("show-tour", { bubbles: true, detail: { tour, origin } }));
}

/** Every feature guide in one place, to watch again at any time. */
export function renderHelp(): TemplateResult {
  return html`
    <h2 class="group-label">${t("Feature guides")}</h2>
    <div class="list">
      ${guides.map(
        ({ tour, title, detail }) =>
          html`<div class="list-row">
            <span><strong>${t(title)}</strong><small>${t(detail)}</small></span>
            <button
              type="button"
              class="secondary-button compact"
              aria-label=${t("Watch: {title}", { title: t(title) })}
              @click=${(event: Event) => watch(event, tour)}
            >
              ${t("Watch")}
            </button>
          </div>`,
      )}
      <div class="list-row">
        <span
          ><strong>${t("Themes")}</strong><small>${t("Sketch, Minimal and Classic")}</small></span
        >
        <button
          type="button"
          class="secondary-button compact"
          aria-label=${t("Themes: take a look")}
          @click=${(event: Event) =>
            event.currentTarget!.dispatchEvent(new Event("show-themes", { bubbles: true }))}
        >
          ${t("Take a look")}
        </button>
      </div>
    </div>
  `;
}
