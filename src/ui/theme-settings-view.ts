import { t } from "../i18n";
import { html, type TemplateResult } from "lit";
import { uiThemes, type AppearancePreferences, type UiTheme } from "./theme";

const themeLabels: Record<UiTheme, string> = {
  system: "Follow system",
  midnight: "Midnight",
  porcelain: "Porcelain",
  aurora: "Aurora",
  cinema: "Cinema",
};

/** A small window painted in the theme's own tokens; "system" shows both halves. */
function swatch(theme: UiTheme): TemplateResult {
  const pane = (name: string) => html`
    <span class="theme-swatch-pane" data-theme=${name}>
      <i class="theme-swatch-bar"></i><i class="theme-swatch-accent"></i
      ><i class="theme-swatch-island"></i>
    </span>
  `;
  return html`<span class="theme-swatch" aria-hidden="true">
    ${theme === "system" ? [pane("midnight"), pane("porcelain")] : pane(theme)}
  </span>`;
}

export function renderThemeSettings(
  appearance: AppearancePreferences,
  onChange: (next: AppearancePreferences) => void,
): TemplateResult {
  return html`
    <h2 class="group-label">${t("Appearance")}</h2>
    <div class="list">
      <div class="list-row theme-row">
        <strong id="theme-label">${t("Theme")}</strong>
        <div class="theme-choices" role="radiogroup" aria-labelledby="theme-label">
          ${uiThemes.map(
            (theme) => html`
              <label class="theme-choice">
                <input
                  type="radio"
                  name="ui-theme"
                  .checked=${appearance.family === "classic" && appearance.theme === theme}
                  @change=${() => onChange({ ...appearance, family: "classic", theme })}
                />
                ${swatch(theme)}<span>${t(themeLabels[theme])}</span>
              </label>
            `,
          )}
        </div>
      </div>
      <label class="list-row">
        <strong>${t("Reduce motion")}</strong>
        <input
          class="switch"
          type="checkbox"
          role="switch"
          .checked=${appearance.reduceMotion}
          @change=${(event: Event) =>
            onChange({ ...appearance, reduceMotion: (event.target as HTMLInputElement).checked })}
        />
      </label>
    </div>
  `;
}
