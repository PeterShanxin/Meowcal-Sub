import "./recognition-pack-view";
import { t } from "../i18n";
import { html, nothing, type TemplateResult } from "lit";
import { ref } from "lit/directives/ref.js";
import { morphWidth } from "./motion";
import type { UiSnapshot } from "./contracts";
import { icon } from "./icons";
import { backendUnavailablePhase } from "./home-state";
import { cpuCompatibilityRow } from "./acceleration-row";
import { renderAutomaticSettings } from "./automatic-settings-view";
import type { SettingsActions } from "./settings-view";

interface EngineRow {
  chip: string;
  actionIsPrimary: boolean;
  canTest: boolean;
}

function engineRow(snapshot: UiSnapshot): EngineRow {
  const phase = snapshot.engine?.phase ?? "unknown";
  if (snapshot.busy === "loading" || phase === "preparing" || phase === "busy") {
    const chip =
      snapshot.busy === "loading" ? t("Checking") : phase === "busy" ? t("Busy") : t("Preparing");
    return {
      chip,
      actionIsPrimary: false,
      canTest: false,
    };
  }
  if (phase === "ready" || phase === "notRunning" || phase === "notrunning") {
    return {
      chip: phase === "ready" ? t("Ready") : t("Installed, stopped"),
      actionIsPrimary: false,
      canTest: true,
    };
  }
  if (phase === backendUnavailablePhase) {
    return {
      chip: t("Backend offline"),
      actionIsPrimary: false,
      canTest: false,
    };
  }
  if (phase === "notInstalled" || phase === "notinstalled") {
    return {
      chip: t("Not installed"),
      actionIsPrimary: true,
      canTest: false,
    };
  }
  return {
    chip: t("Needs repair"),
    actionIsPrimary: true,
    canTest: false,
  };
}

/** The Test button tells its own story: Test → Testing… → ✓ 312 ms. */
function testLabel({ busy, notice, noticeParameters }: UiSnapshot): TemplateResult {
  if (busy === "saving" && notice === "Running a private sample translation…")
    return html`${icon("spinner", "spin")}<span>${t("Testing…")}</span>`;
  if (notice === "Sample passed{latency}")
    return html`${icon("check")}<span
        >${String(noticeParameters?.latency ?? "").replace(/^ · /, "")}</span
      >`;
  return html`<span>${t("Test")}</span>`;
}

export function renderEngine(snapshot: UiSnapshot, actions: SettingsActions): TemplateResult {
  const engine = engineRow(snapshot);
  return html`
    <div class="list">
      <div class="list-row">
        <span><strong>${t("Translation engine")}</strong><small>${engine.chip}</small></span>
        <span class="row-end">
          <button
            class="secondary-button engine-test"
            type="button"
            aria-label=${t("Test")}
            title=${engine.canTest ? nothing : t("Available once the engine is ready")}
            @click=${actions.onTest}
            ?disabled=${snapshot.settingsRead !== "ready" || !engine.canTest || snapshot.busy !== "idle"}
            ${ref(morphWidth)}
          >
            ${testLabel(snapshot)}
          </button>
          <button
            class=${engine.actionIsPrimary ? "primary-button compact" : "secondary-button"}
            type="button"
            @click=${actions.onRepair}
            ?disabled=${snapshot.running || snapshot.busy !== "idle" || ["preparing", "busy"].includes(snapshot.engine?.phase ?? "")}
          >
            ${icon("wrench")}${t("Check & Repair")}
          </button>
        </span>
      </div>
      <fieldset class="settings-controls" ?disabled=${snapshot.settingsRead !== "ready"}>
        ${renderAutomaticSettings(snapshot, actions.onAutomatic)}
        ${cpuCompatibilityRow(snapshot.settings.translation.localEngine.cpuOnly, actions.onCpuOnly)}
      </fieldset>
    </div>
    <div class="list">
      <meowcal-recognition-packs .snapshot=${snapshot}></meowcal-recognition-packs>
    </div>
  `;
}
