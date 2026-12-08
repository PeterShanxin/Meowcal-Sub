import { t, getUiLanguage, type UiLanguage } from "../i18n";
import { html, nothing, type TemplateResult } from "lit";
import { ref } from "lit/directives/ref.js";
import { morphWidth } from "./motion";
import type { LogLevel, OcrEngine, UiSnapshot } from "./contracts";
import { icon } from "./icons";
import { backendUnavailablePhase } from "./home-state";
import { deriveUpdatePresentation, isUpdateAvailable } from "./update-state";
import { renderUpdateNotes } from "./update-notes-view";
import { renderAutomaticSettings } from "./automatic-settings-view";
import { renderLogging } from "./logging-view";
import { renderShortcutSettings, type ShortcutConfig } from "./shortcut-settings";
import { profileOf, type Profile } from "./recognition";
import type { AppearancePreferences } from "./theme";
import { renderThemeSettings } from "./theme-settings-view";

type Recognition = "fast" | "balanced" | "accurate";

interface SettingsActions {
  onUiLanguage(value: UiLanguage): void;
  onAppearance(next: AppearancePreferences): void;
  onAbout(): void;
  onLogLevel(level: LogLevel): void;
  onTranslationShortcuts(config: ShortcutConfig): void;
  onRecognition(value: Recognition): void;
  onAutomatic?(action: import("./automatic-profile").AutomaticAction): void;
  onOcrEngine(engine: OcrEngine): void;
  onProfile(profile: Profile): void;
  onContinuity(enabled: boolean): void;
  onTranslateAllOcrText(enabled: boolean): void;
  onRepair(): void;
  onTest(): void;
  onDeveloper(enabled: boolean): void;
  onDiagnostics(enabled: boolean): void;
  onShowInScreenCapture(enabled: boolean): void;
  onCheckUpdates(): void;
  onInstallUpdate(): void;
  onAutoCheckUpdates(enabled: boolean): void;
  onCpuOnly(enabled: boolean): void;
}

interface EngineRow {
  chip: string;
  actionIsPrimary: boolean;
  canTest: boolean;
}

function recognition(snapshot: UiSnapshot): Recognition {
  const config = snapshot.settings.translation.ocr;
  if (config.enableMultiPass || config.validationStrictness === "strict") return "accurate";
  if (!config.preprocessingEnabled || config.validationStrictness === "permissive") return "fast";
  return "balanced";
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
      chip: t("Ready"),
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

function switchRow(
  title: string,
  detail: string,
  checked: boolean,
  onChange: (checked: boolean) => void,
  hint?: string,
): TemplateResult {
  return html`
    <label class="list-row">
      <span
        ><strong
          >${title}${hint ? html` <span class="info-hint" tabindex="0" role="img" aria-label=${hint} title=${hint}>${icon("info")}</span>` : nothing}</strong
        ><small>${detail}</small></span
      >
      <input
        class="switch"
        type="checkbox"
        role="switch"
        .checked=${checked}
        @change=${(event: Event) => onChange((event.target as HTMLInputElement).checked)}
      />
    </label>
  `;
}

function renderEngineAndUpdates(snapshot: UiSnapshot, actions: SettingsActions): TemplateResult {
  const engine = engineRow(snapshot);
  const update = deriveUpdatePresentation(snapshot.update, snapshot.appVersion);
  const hasUpdate = isUpdateAvailable(snapshot.update);
  const runUpdate = update.action === "install" ? actions.onInstallUpdate : actions.onCheckUpdates;
  return html`
    <h2 class="group-label">${t("Engine and updates")}</h2>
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
        ${switchRow(
          t("Automatically check for updates"),
          t("At most once a day, after startup"),
          snapshot.settings.autoCheckUpdates !== false,
          actions.onAutoCheckUpdates,
        )}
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
      </fieldset>
    </div>
    ${snapshot.update.kind === "available" ? renderUpdateNotes(snapshot.update.version, update.notes) : nothing}
  `;
}

function renderDeveloper(snapshot: UiSnapshot, actions: SettingsActions): TemplateResult {
  return html`
    <details class="disclosure" ?open=${snapshot.developerMode}>
      <summary>${icon("chevron-right")}${t("Developer options")}</summary>
      <div class="list">
        ${switchRow(
          t("Developer mode"),
          t("Diagnostics for development only"),
          snapshot.developerMode,
          actions.onDeveloper,
        )}
        ${
          snapshot.developerMode
            ? html`
                ${switchRow(
                  t("Show subtitle diagnostics"),
                  t("Adds recognition details beside the live subtitles"),
                  snapshot.settings.overlay.showDiagnostics,
                  actions.onDiagnostics,
                )}
                <div class="list-row developer-readout">
                  <span>${t("Engine phase")}</span
                  ><code>${snapshot.engine?.phase ?? t("Unknown")}</code>
                </div>
                <div class="list-row developer-readout">
                  <span>${t("Support code")}</span
                  ><code>${snapshot.engine?.supportCode ?? t("None")}</code>
                </div>
              `
            : nothing
        }
      </div>
    </details>
  `;
}

const profileDetail: Record<Profile | "custom", string> = {
  automatic: "PP-OCRv6 reads subtitles. Translation adapts to this PC.",
  compatibility: "Windows OCR and CPU translation, for graphics drivers that misbehave",
  custom: "Set under Advanced",
};

const koreanNote = "Korean subtitles always use Windows OCR, because PP-OCRv6 cannot read Korean.";

function renderProfile(snapshot: UiSnapshot, actions: SettingsActions): TemplateResult {
  const profile = profileOf(snapshot.settings);
  return html`
    <label class="list-row">
      <span
        ><strong
          >${t("Profile")}
          <span class="info-hint" role="img" aria-label=${t(koreanNote)} title=${t(koreanNote)}
            >${icon("info")}</span
          ></strong
        ><small>${t(profileDetail[profile])}</small></span
      >
      <select
        class="select compact"
        @change=${(event: Event) =>
          actions.onProfile((event.target as HTMLSelectElement).value as Profile)}
      >
        <option value="automatic" .selected=${profile === "automatic"}>${t("Automatic")}</option>
        <option value="compatibility" .selected=${profile === "compatibility"}>
          ${t("Compatibility")}
        </option>
        ${profile === "custom" ? html`<option value="custom" disabled .selected=${true}>${t("Custom")}</option>` : nothing}
      </select>
    </label>
  `;
}

function renderAdvanced(snapshot: UiSnapshot, actions: SettingsActions): TemplateResult {
  const ocr = snapshot.settings.translation.ocr;
  return html`
    <details class="disclosure">
      <summary>${icon("chevron-right")}${t("Advanced")}</summary>
      <div class="list">
        <label class="list-row">
          <span
            ><strong>${t("Text recognition")}</strong
            ><small>${t("PP-OCRv6 reads subtitles more steadily")}</small></span
          >
          <select
            class="select compact"
            .value=${ocr.engine}
            @change=${(event: Event) =>
              actions.onOcrEngine((event.target as HTMLSelectElement).value as OcrEngine)}
          >
            <option value="ppOcrV6">PP-OCRv6</option>
            <option value="windows">Windows OCR</option>
          </select>
        </label>
        ${switchRow(
          t("Run the engine on CPU only"),
          t("Try this if translations come out garbled or your PC stalls"),
          snapshot.settings.translation.localEngine.cpuOnly,
          actions.onCpuOnly,
        )}
        ${
          ocr.engine === "windows"
            ? html`<label class="list-row">
                <span
                  ><strong>${t("Recognition quality")}</strong
                  ><small>${t("Balanced suits most subtitles")}</small></span
                >
                <select
                  class="select compact"
                  .value=${recognition(snapshot)}
                  @change=${(event: Event) =>
                    actions.onRecognition((event.target as HTMLSelectElement).value as Recognition)}
                >
                  <option value="fast">${t("Fast")}</option>
                  <option value="balanced">${t("Balanced")}</option>
                  <option value="accurate">${t("Accurate")}</option>
                </select>
              </label>`
            : nothing
        }
      </div>
    </details>
  `;
}

export function renderSettings(snapshot: UiSnapshot, actions: SettingsActions): TemplateResult {
  return html`
    <main class="screen" aria-labelledby="settings-title">
      <div class="page">
        <header class="page-head">
          <h1 id="settings-title" tabindex="-1">${t("Settings")}</h1>
        </header>

        <fieldset class="settings-controls" ?disabled=${snapshot.settingsRead !== "ready"}>
          <div class="list">
            <label class="list-row">
              <span
                ><strong>${t("App language")}</strong
                ><small
                  >${t("Applies immediately. Subtitle languages stay unchanged.")}</small
                ></span
              >
              <select
                class="select compact"
                aria-label=${t("App language")}
                ?disabled=${snapshot.busy === "loading"}
                .value=${getUiLanguage()}
                @change=${(event: Event) => actions.onUiLanguage((event.target as HTMLSelectElement).value as UiLanguage)}
              >
                <option value="system" ?selected=${getUiLanguage() === "system"}>
                  ${t("System default")}
                </option>
                <option value="en" lang="en" ?selected=${getUiLanguage() === "en"}>English</option>
                <option value="zh-CN" lang="zh-CN" ?selected=${getUiLanguage() === "zh-CN"}>
                  简体中文
                </option>
              </select>
            </label>
          </div>
          ${renderThemeSettings(snapshot.settings.appearance, actions.onAppearance)}
          <h2 class="group-label">${t("Translation")}</h2>
          <div class="list">
            ${switchRow(
              t("Translate any text"),
              t("Pages, apps, and games, not just subtitles"),
              snapshot.settings.translation.translateAllOcrText,
              actions.onTranslateAllOcrText,
            )}
            ${switchRow(
              t("Keep names consistent"),
              t("Remembers names and terms across nearby lines"),
              snapshot.settings.translation.enableContextAware,
              actions.onContinuity,
            )}
            ${renderProfile(snapshot, actions)}
          </div>
          <h2 class="group-label">${t("Capture overlay")}</h2>
          <div class="list">
            ${switchRow(
              t("Show overlay in recordings and streams"),
              t("Applies the next time you start translation"),
              snapshot.settings.overlay.showInScreenCapture === true,
              actions.onShowInScreenCapture,
              t(
                "When enabled, the overlay can appear in supported recordings and streams. To avoid translating its own output, Meowcal keeps the subtitle box outside the OCR region.",
              ),
            )}
          </div>
          ${snapshot.shortcuts ? renderShortcutSettings(snapshot.shortcuts, snapshot.shortcutError, snapshot.shortcutSaving ?? false, actions.onTranslationShortcuts) : nothing}
          ${renderAdvanced(snapshot, actions)}
        </fieldset>
        ${renderEngineAndUpdates(snapshot, actions)}
        <fieldset class="settings-controls" ?disabled=${snapshot.settingsRead !== "ready"}>
          ${renderLogging(snapshot.settings.logging.level, actions.onLogLevel)}
          ${renderDeveloper(snapshot, actions)}
        </fieldset>
        <div class="list">
          <button class="list-row about-entry" type="button" @click=${actions.onAbout}>
            <strong>${t("About")}</strong>${icon("chevron-right")}
          </button>
        </div>
      </div>
    </main>
  `;
}
