import { t } from "../i18n";
import { html, nothing, type TemplateResult } from "lit";
import type { UiSnapshot } from "./contracts";
import { icon } from "./icons";
import { deriveUpdatePresentation, isUpdateAvailable } from "./update-state";
import { renderUpdateNotes } from "./update-notes-view";
import type { SettingsActions } from "./settings-view";
import { switchRow } from "./switch-row";

/**
 * The Updates group on the About page: the app's own version is there, so its
 * update lives beside it rather than among the engine settings.
 */
export function renderUpdates(snapshot: UiSnapshot, actions: SettingsActions): TemplateResult {
  const update = deriveUpdatePresentation(snapshot.update, snapshot.appVersion);
  const hasUpdate = isUpdateAvailable(snapshot.update);
  const runUpdate = update.action === "check" ? actions.onCheckUpdates : actions.onInstallUpdate;
  // The update feed carries only the setup installer, which removes an MSI
  // installation first, so Windows asks twice the one time this happens.
  const fromMsi = hasUpdate && update.action === "install" && snapshot.installedFromMsi === true;
  return html`
    <h2 class="group-label">${t("Updates")}</h2>
    <div class="list">
      <div class=${hasUpdate ? "list-row update-available-row" : "list-row"}>
        <span
          ><strong
            >${update.headline}${hasUpdate ? html`<span class="update-badge" aria-hidden="true">${t("New")}</span>` : nothing}</strong
          ><small>${update.detail}</small></span
        >
        <button
          class=${hasUpdate ? "primary-button compact" : "secondary-button"}
          type="button"
          @click=${() => {
            if (update.action !== "none") runUpdate();
          }}
          ?disabled=${update.actionDisabled}
        >
          ${icon(update.action === "install" ? "download" : "update")}${update.actionLabel}
        </button>
      </div>
      ${
        fromMsi
          ? html`<p class="list-row update-msi-note">
              ${t(
                "This time only, Windows asks twice right after you start the update: to remove the old version, then for permission to install. Later updates don't ask.",
              )}
            </p>`
          : nothing
      }
      ${snapshot.update.kind === "available" ? renderUpdateNotes(snapshot.update.version, update.notes) : nothing}
      <fieldset
        class="settings-controls"
        aria-describedby=${snapshot.settingsRead !== "ready" ? "settings-lock" : nothing}
        ?disabled=${snapshot.settingsRead !== "ready"}
      >
        ${switchRow(
          t("Automatically check for updates"),
          t("Once a day, including in the system tray"),
          snapshot.settings.autoCheckUpdates !== false,
          actions.onAutoCheckUpdates,
        )}
      </fieldset>
    </div>
  `;
}
