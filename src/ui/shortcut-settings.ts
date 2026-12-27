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
  selectActive: boolean;
  savedActive: boolean;
  selectError: string | null;
  savedError: string | null;
  error: string | null;
}

export interface ShortcutFailure {
  code: string;
  config: ShortcutConfig;
}

const defaults = { selectArea: "Ctrl+Alt+R", startSaved: "Ctrl+Alt+T" };

const errors = {
  INVALID_SHORTCUT:
    "Use Ctrl or Alt with A–Z, a top-row digit or F1–F11. Alt+F4 and AltGr are unavailable.",
  DUPLICATE_SHORTCUT: "Use a different shortcut for each action.",
  SHORTCUT_UNAVAILABLE: "Global shortcuts are unavailable.",
  SHORTCUT_SAVE_FAILED: "Could not save the shortcuts.",
} as const;

export function shortcutError(code: string, config: ShortcutConfig): string {
  if (code === "SELECT_SHORTCUT_IN_USE" || code === "SAVED_SHORTCUT_IN_USE") {
    const shortcut = code === "SELECT_SHORTCUT_IN_USE" ? config.selectArea : config.startSaved;
    return t("{shortcut} is already in use.", { shortcut });
  }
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
  error: ShortcutFailure | null | undefined,
  busy: boolean,
  save: (config: ShortcutConfig) => void,
): TemplateResult {
  const config = status.config;
  const changed =
    config.selectArea !== defaults.selectArea || config.startSaved !== defaults.startSaved;
  const failure =
    error ??
    (status.error && !status.selectError && !status.savedError
      ? { code: status.error, config }
      : null);
  const row = (field: "selectArea" | "startSaved", label: string, detail?: string) => {
    const conflict = field === "selectArea" ? status.selectError : status.savedError;
    const active = field === "selectArea" ? status.selectActive : status.savedActive;
    const partial = status.selectActive !== status.savedActive;
    const feedbackId = `shortcut-${field}-feedback`;
    return html`
      <label class="list-row">
        <span>
          <strong id="shortcut-${field}-label">${label}</strong>
          ${active && partial ? html`<small id="${feedbackId}">${t("Shortcut active")}</small>` : nothing}
          ${detail ? html`<small id="shortcut-${field}-detail">${detail}</small>` : nothing}
        </span>
        <span class="shortcut-field">
          <input
            class="shortcut-input"
            aria-labelledby="shortcut-${field}-label"
            aria-describedby="shortcut-${field}-hint ${detail ? `shortcut-${field}-detail` : ""} ${conflict || (active && partial) ? feedbackId : ""}"
            aria-errormessage="shortcut-${field}-invalid"
            readonly
            .value=${config[field]}
            @blur=${(event: FocusEvent) => {
              (event.currentTarget as HTMLInputElement).removeAttribute("aria-invalid");
            }}
            @keydown=${(event: KeyboardEvent) => {
              if (
                event.repeat ||
                event.isComposing ||
                ["Tab", "Escape", "Control", "Shift", "Alt", "Meta", "AltGraph"].includes(event.key)
              )
                return;
              const value = shortcutFromKey(event);
              const input = event.currentTarget as HTMLInputElement;
              input.ariaInvalid = String(value === null);
              event.preventDefault();
              if (value === null) return;
              if (value !== config[field]) save({ ...config, [field]: value });
            }}
          />
          <span class="shortcut-hint" id="shortcut-${field}-hint"
            >${t("Press a new shortcut")}</span
          >
        </span>
        ${
          conflict
            ? html`<span id="${feedbackId}" class="shortcut-feedback" role="alert">
                ${conflict === "SHORTCUT_UNAVAILABLE" ? t("{shortcut} is unavailable.", { shortcut: config[field] }) : shortcutError(conflict, config)}
              </span>`
            : nothing
        }
        <span
          id="shortcut-${field}-invalid"
          class="shortcut-feedback shortcut-invalid"
          role="alert"
        >
          ${shortcutError("INVALID_SHORTCUT", config)}
        </span>
      </label>
    `;
  };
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
          failure
            ? html`<p class="shortcut-note" role="alert">
                ${shortcutError(failure.code, failure.config)}
              </p>`
            : nothing
        }
        ${
          changed
            ? html`<div class="shortcut-note">
                <button
                  type="button"
                  class="secondary-button compact"
                  @click=${() => save({ ...config, ...defaults })}
                >
                  ${t("Restore defaults")}
                </button>
              </div>`
            : nothing
        }
      </div>
    </fieldset>
  `;
}
