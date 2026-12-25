import { html, nothing } from "lit";
import { t } from "../i18n";
import type { UiSnapshot } from "./contracts";
import { operationReason } from "./home-state";
import type { AutomaticAction } from "./automatic-profile";

export function currentBackend({ automatic, engine, running, settings }: UiSnapshot) {
  if (!running && engine?.phase !== "ready") return;
  if (settings.translation.localEngine.cpuOnly || automatic?.cpuLocked) return "CPU";
  // Recovery can change the processor without refreshing the Settings snapshot.
  if (!running) return engine?.acceleration?.toUpperCase();
}

function automaticDescription(snapshot: UiSnapshot) {
  const backend = currentBackend(snapshot);
  const selected = snapshot.automatic?.selected;
  if (!backend)
    return selected
      ? t("Saved choice: {backend}", { backend: selected.toUpperCase() })
      : t("Measure translation on this PC");
  const ms = snapshot.automatic?.latencyMs;
  if (!ms || !Number.isFinite(ms) || ms < 1) return t("Using {backend}", { backend });
  const seconds = Number((ms / 1000).toFixed(ms < 100 ? 3 : 1));
  return t("Using {backend}, about {seconds} seconds per line", { backend, seconds });
}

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
          >${t("CPU only after an engine problem. Restart the app to try calibration again.")}</small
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
          ><small id="automatic-reason">${reason || automaticDescription(snapshot)}</small></span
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
