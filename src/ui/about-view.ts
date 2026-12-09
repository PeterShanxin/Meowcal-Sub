import { t } from "../i18n";
import { html, type TemplateResult } from "lit";
import { brandLogo, icon } from "./icons";
import { renderModelTerms, renderNonAffiliation, renderProviderLine } from "./model-license";
import type { SettingsSection } from "./settings-sections";
import "../styles/about.css";

export interface AboutActions {
  onSection(section: SettingsSection): void;
  onFeedback(): void;
}

export function renderAbout(version: string | null, actions: AboutActions): TemplateResult {
  return html`
    <div class="about">
      <section class="list about-identity">
        <div class="about-heading">
          <span class="about-tile">${brandLogo()}</span>
          <h2>${t("Meowcal Sub")}</h2>
          <span class="about-version">${version ?? t("Version unavailable")}</span>
        </div>
        <div class="about-actions">
          <a
            class="secondary-button"
            href="https://github.com/PeterShanxin/Meowcal-Sub"
            target="_blank"
            rel="noopener noreferrer"
            aria-label=${t("Meowcal Sub on GitHub")}
            >GitHub ↗</a
          >
          <button
            class="secondary-button"
            type="button"
            @click=${() => actions.onSection("engine")}
          >
            ${t("Check for updates")}
          </button>
        </div>
      </section>
      <div class="list about-list">
        <button class="list-row about-row" type="button" @click=${actions.onFeedback}>
          <strong>${t("Send feedback")}</strong>${icon("chevron-right")}
        </button>
        <details class="about-terms">
          <summary class="list-row about-row">
            <strong>${t("Translation model terms")}</strong>${icon("chevron-right")}
          </summary>
          <div class="about-terms-body">${renderNonAffiliation()} ${renderModelTerms()}</div>
        </details>
      </div>
      <div class="about-provider">${renderProviderLine()}</div>
    </div>
  `;
}
