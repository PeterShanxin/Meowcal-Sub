import { html, nothing } from "lit";
import { t } from "../i18n";
import type { UiSnapshot } from "./contracts";
import { operationReason } from "./home-state";
import type { AutomaticAction } from "./automatic-profile";

export function renderAutomaticSettings(
  snapshot: UiSnapshot,
  onAutomatic?: (action: AutomaticAction) => void,
) {
  if (snapshot.settings.translation.localEngine.cpuOnly) return nothing;
  if (snapshot.automatic?.cpuLocked) {
    return html`<div class="list-row">
      <span
        ><strong>${t("Automatic acceleration")}</strong>
        <small
          >${t("Using CPU after an engine problem. Restart the app to try calibration again.")}</small
        ></span
      >
    </div>`;
  }
  const disabled = snapshot.running || snapshot.busy !== "idle";
  const reason = snapshot.running
    ? snapshot.automatic?.canDownload
      ? t("Stop translation to change acceleration settings.")
      : t("Stop translation to recalibrate.")
    : operationReason(snapshot);
  const describedBy = reason ? "automatic-reason" : nothing;
  return snapshot.automatic?.canCalibrate
    ? html`<div class="list-row automatic-settings">
        <span
          ><strong>${t("Automatic acceleration")}</strong
          ><small id="automatic-reason"
            >${reason || (snapshot.automatic.selected ? t("Calibrated for {backend}", { backend: snapshot.automatic.selected.toUpperCase() }) : t("Measure translation on this PC"))}</small
          ></span
        >
        <span class="row-end">
          ${snapshot.automatic.canDownload ? html`<button type="button" class="secondary-button" aria-describedby=${describedBy} ?disabled=${disabled} @click=${() => onAutomatic?.("download")}>${t("Download acceleration ({size} MiB)", { size: Math.ceil(snapshot.automatic.downloadBytes / 1048576) })}</button>` : nothing}
          <button
            type="button"
            class="secondary-button"
            aria-describedby=${describedBy}
            ?disabled=${disabled}
            @click=${() => onAutomatic?.("calibrate")}
          >
            ${t("Recalibrate")}
          </button>
        </span>
      </div>`
    : nothing;
}
