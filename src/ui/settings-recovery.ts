import { html, nothing, type TemplateResult } from "lit";
import { t } from "../i18n";
import "../styles/settings-recovery.css";
import type { UiSnapshot } from "./contracts";
import { errorMessage } from "./error-copy";
import { icon } from "./icons";
import { DISMISSED_KEY, pendingSettingsRecovery, recoveryText } from "./settings-recovery-state";

/** Says once on Home that the settings were recovered. `onClose` repaints the page. */
export function renderSettingsRecovery(
  snapshot: UiSnapshot,
  onClose: () => void,
  onError: (error: string) => void,
): TemplateResult | typeof nothing {
  const recovery = pendingSettingsRecovery(snapshot);
  if (!recovery) return nothing;
  const close = () => {
    sessionStorage.setItem(DISMISSED_KEY, "1");
    // The pressed button is about to go; the next one is under the heading.
    document.querySelector<HTMLElement>("#home-title")?.focus();
    onClose();
  };
  const updates = window.TauriBridge.updates;
  const button = (label: string, action: () => Promise<unknown>) =>
    html`<button
      type="button"
      class="secondary-button compact"
      @click=${() => void action().catch((error) => onError(errorMessage(error)))}
    >
      ${label}
    </button>`;
  return html`<section class="settings-recovery" role="status">
    ${icon("alert")}
    <div>
      <p>${recoveryText(recovery)}</p>
      <div class="settings-recovery-actions">
        ${
          recovery.kind !== "inUse"
            ? nothing
            : updates
              ? button(t("Reopen Meowcal"), () => updates.restart())
              : // Store and portable copies cannot restart themselves.
                button(t("Quit Meowcal"), () => window.TauriBridge.invoke("quit_initial_setup"))
        }
        ${
          recovery.kind === "defaults"
            ? button(t("Set up again"), () =>
                window.TauriBridge.invoke("open_engine_wizard").then(close),
              )
            : nothing
        }
        ${
          recovery.damagedFile
            ? button(t("Show the damaged file"), () =>
                window.TauriBridge.invoke("plugin:opener|reveal_item_in_dir", {
                  paths: [recovery.damagedFile],
                }),
              )
            : nothing
        }
      </div>
    </div>
    <button type="button" class="toast-dismiss" aria-label=${t("Dismiss")} @click=${close}>
      ${icon("close")}
    </button>
  </section>`;
}
