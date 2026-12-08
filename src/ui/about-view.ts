import { t } from "../i18n";
import { html, type TemplateResult } from "lit";
import { renderModelLicense, renderProvider } from "./model-license";

export function renderAbout(version: string | null): TemplateResult {
  return html`
    <div class="about-identity">
      <h2>${t("Meowcal Sub")}</h2>
      <p class="about-version">${version ?? t("Version unavailable")}</p>
      <a
        href="https://github.com/PeterShanxin/Meowcal-Sub"
        target="_blank"
        rel="noopener noreferrer"
        aria-label=${t("Meowcal Sub on GitHub")}
        >GitHub ↗</a
      >
    </div>
    <div class="about-content">${renderProvider()} ${renderModelLicense()}</div>
  `;
}
