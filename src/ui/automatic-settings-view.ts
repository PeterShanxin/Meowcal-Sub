import { html, nothing } from "lit";
import { t } from "../i18n";
import type { UiSnapshot } from "./contracts";
import type { AutomaticAction } from "./automatic-profile";

export function renderAutomaticSettings(
  snapshot: UiSnapshot,
  onAutomatic?: (action: AutomaticAction) => void,
) {
  return snapshot.automatic?.canCalibrate && !snapshot.settings.translation.localEngine.cpuOnly
    ? html`<div class="list-row">
        <span
          ><strong>${t("Automatic acceleration")}</strong
          ><small
            >${snapshot.automatic.selected ? t("Calibrated for {backend}", { backend: snapshot.automatic.selected.toUpperCase() }) : t("Measure translation on this PC")}</small
          ></span
        >
        <span class="row-end">
          ${snapshot.automatic.canDownload ? html`<button type="button" class="secondary-button" ?disabled=${snapshot.running || snapshot.busy !== "idle"} @click=${() => onAutomatic?.("download")}>${t("Download acceleration ({size} MiB)", { size: Math.ceil(snapshot.automatic.downloadBytes / 1048576) })}</button>` : nothing}
          <button
            type="button"
            class="secondary-button"
            ?disabled=${snapshot.running || snapshot.busy !== "idle"}
            @click=${() => onAutomatic?.("calibrate")}
          >
            ${t("Recalibrate")}
          </button>
        </span>
      </div>`
    : nothing;
}
