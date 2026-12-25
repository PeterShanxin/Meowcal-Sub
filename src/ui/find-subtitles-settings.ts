import { html, nothing, type TemplateResult } from "lit";
import { t } from "../i18n";
import type { UiSnapshot } from "./contracts";
import { autoAreaLimitChoices, normalizeAutoAreaLimit } from "./auto-area-limit";
import "./choice-menu";
import { switchRow } from "./switch-row";

export interface FindSubtitlesActions {
  onFindSubtitles(enabled: boolean): void;
  onAutoAreaLimit(limit: number): void;
  onShowTour(event: Event): void;
}

/** Selector Home links to when it opens this setting. */
export const FIND_SETTING_SELECTOR = "[data-setting=find-subtitles] input.switch";

export function renderFindSubtitles(
  snapshot: UiSnapshot,
  actions: FindSubtitlesActions,
): TemplateResult {
  const { findSubtitles, autoAreaLimit } = snapshot.settings;
  const label = t("Stop finding at this many areas");
  return html`
    <h2 class="group-label">${t("Finding subtitles")}</h2>
    <div class="list" data-setting="find-subtitles">
      ${switchRow(
        t("Find subtitles automatically"),
        t("Start looks over the screen and opens subtitle areas for you"),
        findSubtitles,
        actions.onFindSubtitles,
        undefined,
        false,
        t("Beta"),
      )}
      <div class="list-row">
        <span
          ><strong>${label}</strong>
          ${findSubtitles ? nothing : html`<small id="area-limit-reason">${t("Turn on Find subtitles automatically to set the limit.")}</small>`}</span
        >
        <meowcal-choice-menu
          .label=${label}
          .describedBy=${findSubtitles ? "" : "area-limit-reason"}
          .value=${String(normalizeAutoAreaLimit(autoAreaLimit))}
          .choices=${autoAreaLimitChoices()}
          ?disabled=${!findSubtitles}
          .onPick=${(value: string) => actions.onAutoAreaLimit(Number(value))}
        ></meowcal-choice-menu>
      </div>
    </div>
    <p class="support-line">
      <button type="button" class="link-button" @click=${actions.onShowTour}>
        ${t("See how it works")}
      </button>
    </p>
  `;
}
