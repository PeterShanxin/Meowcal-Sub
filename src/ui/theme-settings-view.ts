import { html, type TemplateResult } from "lit";
import { t } from "../i18n";
import "./home-art";
import {
  chooseFamily,
  resolveTheme,
  systemPrefersLight,
  themeFamilies,
  themeModes,
  uiThemes,
  type AppearancePreferences,
  type ThemeFamily,
  type ThemeMode,
  type UiTheme,
} from "./theme";

export const THEME_SETTING_SELECTOR = "#theme-label";

const familyLabels: Record<ThemeFamily, string> = {
  sketch: "Sketch",
  minimal: "Minimal",
  classic: "Classic",
};

const modeLabels: Record<ThemeMode, string> = {
  system: "Follow system",
  light: "Light",
  dark: "Dark",
};

const paletteLabels: Record<UiTheme, string> = {
  system: "Follow system",
  midnight: "Midnight",
  porcelain: "Porcelain",
  aurora: "Aurora",
  cinema: "Cinema",
};

/** Home in miniature, painted in the colours that choosing the theme would give now. */
const homePreviews: Record<ThemeFamily, TemplateResult> = {
  sketch: html`<i class="mini-title"></i><i class="mini-pills"></i><i class="mini-start"></i
    ><meowcal-art name="popcorn"></meowcal-art>`,
  minimal: html`<i class="mini-original"></i><i class="mini-title"></i><i class="mini-pills"></i
    ><i class="mini-start"></i>`,
  classic: html`<i class="mini-title"></i><i class="mini-field"></i><i class="mini-field"></i
    ><i class="mini-start"></i><i class="mini-last"></i>`,
};

function familyCard(
  family: ThemeFamily,
  appearance: AppearancePreferences,
  onChange: (next: AppearancePreferences) => void,
) {
  return html`<label class="family-card">
    <input
      type="radio"
      name="ui-theme-family"
      .checked=${appearance.family === family}
      @change=${() => onChange(chooseFamily(appearance, family))}
    />
    <span
      class="family-preview"
      data-preview=${family}
      data-theme=${resolveTheme({ ...appearance, family }, systemPrefersLight())}
      aria-hidden="true"
      >${homePreviews[family]}</span
    >
    <span>${t(familyLabels[family])}</span>
  </label>`;
}

/** A small window painted in the palette's own tokens; "system" shows both halves. */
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

function paletteRow(
  appearance: AppearancePreferences,
  onChange: (next: AppearancePreferences) => void,
) {
  return html`<div class="list-row theme-row">
    <strong id="palette-label">${t("Palette")}</strong>
    <div class="theme-choices" role="radiogroup" aria-labelledby="palette-label">
      ${uiThemes.map(
        (theme) => html`
          <label class="theme-choice">
            <input
              type="radio"
              name="ui-theme"
              .checked=${appearance.theme === theme}
              @change=${() => onChange({ ...appearance, theme })}
            />
            ${swatch(theme)}<span>${t(paletteLabels[theme])}</span>
          </label>
        `,
      )}
    </div>
  </div>`;
}

function modeRow(
  appearance: AppearancePreferences,
  onChange: (next: AppearancePreferences) => void,
) {
  return html`<div class="list-row">
    <strong id="mode-label">${t("Light or dark")}</strong>
    <div class="segmented" role="group" aria-labelledby="mode-label">
      ${themeModes.map(
        (mode) =>
          html`<button
            type="button"
            aria-pressed=${String(appearance.mode === mode)}
            @click=${() => onChange({ ...appearance, mode })}
          >
            ${t(modeLabels[mode])}
          </button>`,
      )}
    </div>
  </div>`;
}

export function renderThemeSettings(
  appearance: AppearancePreferences,
  onChange: (next: AppearancePreferences) => void,
): TemplateResult {
  const classic = appearance.family === "classic";
  return html`
    <h2 class="group-label" id="theme-label" tabindex="-1">${t("Theme")}</h2>
    <div class="family-cards" role="radiogroup" aria-labelledby="theme-label">
      ${themeFamilies.map((family) => familyCard(family, appearance, onChange))}
    </div>
    <div class="list">
      ${classic ? paletteRow(appearance, onChange) : modeRow(appearance, onChange)}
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
