import { t } from "../i18n";
import { html, type TemplateResult } from "lit";
import type { UiSnapshot } from "./contracts";
import { brandLogo, icon } from "./icons";
import { renderModelTerms, renderNonAffiliation, renderProviderLine } from "./model-license";
import type { SettingsActions } from "./settings-view";
import { renderUpdates } from "./update-settings-view";
import "../styles/about.css";

export function renderAbout(snapshot: UiSnapshot, actions: SettingsActions): TemplateResult {
  return html`
    <div class="about">
      <section class="list about-identity">
        <div class="about-heading">
          <span class="about-tile">${brandLogo()}</span>
          <h2>${t("Meowcal Sub")}</h2>
          <span class="about-version">${snapshot.appVersion ?? t("Version unavailable")}</span>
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
        </div>
      </section>
      ${renderUpdates(snapshot, actions)}
      <h2 class="group-label">${t("Help and terms")}</h2>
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
