import { t } from "../i18n";
import { html, type TemplateResult } from "lit";
import { styleMap } from "lit/directives/style-map.js";
import type { OverlayConfig } from "./contracts";

type InkStyle = Pick<OverlayConfig, "textColor" | "lightBackground">;

// Named after what the reader sees: a light plate shows the darker pair.
const names: Record<string, [onDark: string, onLight: string]> = {
  white: ["White", "Black"],
  yellow: ["Yellow", "Brown"],
  blue: ["Blue", "Blue"],
  gray: ["Gray", "Gray"],
};

/** The subtitle text colors, each painted on the plate it will be read on. */
export function inkChoices(
  style: InkStyle,
  group: { name: string; sample?: string },
  onPick: (textColor: string) => void,
): TemplateResult[] {
  const { TEXT_COLORS, subtitleInk, textColorOption } = window.OverlayAppearance;
  const light = style.lightBackground;
  const chosen = textColorOption(style.textColor);
  const choice = (label: string, textColor: string, checked: boolean) => html`
    <label class="ink-choice" title=${label}>
      <input
        type="radio"
        name=${group.name}
        aria-label=${label}
        .checked=${checked}
        @click=${() => onPick(textColor)}
      />
      <span
        class=${light ? "ink-sample light" : "ink-sample"}
        style=${styleMap({ color: subtitleInk({ textColor, lightBackground: light }) })}
        aria-hidden="true"
        >${group.sample ?? label}</span
      >
    </label>
  `;
  return [
    ...TEXT_COLORS.map((option) =>
      choice(t(names[option.id][light ? 1 : 0]), option.onDark, option === chosen),
    ),
    // A color edited into the settings file stays until another is picked.
    ...(chosen ? [] : [choice(t("Custom"), style.textColor, true)]),
  ];
}
