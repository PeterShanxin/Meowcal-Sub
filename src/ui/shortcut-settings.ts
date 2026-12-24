import { html, nothing, type TemplateResult } from "lit";
import { live } from "lit/directives/live.js";
import { t } from "../i18n";

export interface ShortcutConfig {
  enabled: boolean;
  selectArea: string;
  startSaved: string;
}

export interface ShortcutStatus {
  config: ShortcutConfig;
  active: boolean;
  error: string | null;
}

const errors = {
  INVALID_SHORTCUT: "Use Alt or Ctrl plus a letter, number, or F1–F11.",
  DUPLICATE_SHORTCUT: "Use a different shortcut for each action.",
  SELECT_SHORTCUT_IN_USE: "The shortcut for selecting an area is already in use.",
  SAVED_SHORTCUT_IN_USE: "The shortcut for starting or stopping translation is already in use.",
  SHORTCUT_UNAVAILABLE: "Global shortcuts are unavailable.",
  SHORTCUT_SAVE_FAILED: "Could not save the shortcuts.",
} as const;

export function shortcutError(code: string): string {
  if (Object.hasOwn(errors, code)) return t(errors[code as keyof typeof errors]);
  return t(errors.SHORTCUT_SAVE_FAILED);
}

export function shortcutFromKey(
  event: Pick<
    KeyboardEvent,
    | "code"
    | "key"
    | "ctrlKey"
    | "altKey"
    | "shiftKey"
    | "metaKey"
    | "repeat"
    | "isComposing"
    | "getModifierState"
  >,
): string | null {
  if (
    event.repeat ||
    event.isComposing ||
    event.metaKey ||
    event.getModifierState("AltGraph") ||
    (!event.ctrlKey && !event.altKey)
  )
    return null;
  // RegisterHotKey consumes logical letter VKs, not physical key positions.
  const key =
    event.code.startsWith("Key") && /^[A-Za-z]$/.test(event.key)
      ? event.key.toUpperCase()
      : /^(?:Digit([0-9])|(F(?:[1-9]|1[01])))$/.exec(event.code)?.slice(1).find(Boolean);
  if (!key || (key === "F4" && event.altKey && !event.ctrlKey && !event.shiftKey)) return null;
  return [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift", key]
    .filter(Boolean)
    .join("+");
}

export function renderShortcutSettings(
  status: ShortcutStatus,
  error: string | null | undefined,
  busy: boolean,
  save: (config: ShortcutConfig) => void,
): TemplateResult {
  const config = status.config;
  const row = (field: "selectArea" | "startSaved", label: string, detail?: string) => html`
    <label class="list-row">
      <span>
        <strong id="shortcut-${field}-label">${label}</strong>
        ${detail ? html`<small id="shortcut-${field}-detail">${detail}</small>` : nothing}
      </span>
      <span class="shortcut-field">
        <input
          class="shortcut-input"
          aria-labelledby="shortcut-${field}-label"
          aria-describedby=${detail ? `shortcut-${field}-hint shortcut-${field}-detail` : `shortcut-${field}-hint`}
          readonly
          .value=${config[field]}
          @keydown=${(event: KeyboardEvent) => {
            const value = shortcutFromKey(event);
            if (value === null) return;
            event.preventDefault();
            if (value !== config[field]) save({ ...config, [field]: value });
          }}
        />
        <span class="shortcut-hint" id="shortcut-${field}-hint">${t("Press a new shortcut")}</span>
      </span>
    </label>
  `;
  return html`
    <h2 class="group-label" id="shortcut-title">${t("Global shortcuts")}</h2>
    <fieldset class="settings-controls" aria-labelledby="shortcut-title" ?disabled=${busy}>
      <div class="list">
        <label class="list-row">
          <span>
            <strong>${t("Enable global shortcuts")}</strong>
            <small>${t("Works while Meowcal Sub is running, even in the background.")}</small>
          </span>
          <input
            class="switch"
            type="checkbox"
            role="switch"
            .checked=${live(config.enabled)}
            @change=${(e: Event) => save({ ...config, enabled: (e.target as HTMLInputElement).checked })}
          />
        </label>
        ${row("selectArea", t("Select subtitle area"), t("During translation, press to focus the controls. Esc returns to the previous window."))}
        ${row("startSaved", t("Start with saved area"), t("Press again to stop translation."))}
        ${
          error || status.error
            ? html`<p class="shortcut-note" role="alert">
                ${shortcutError(error || status.error || "")}
              </p>`
            : nothing
        }
      </div>
    </fieldset>
  `;
}
