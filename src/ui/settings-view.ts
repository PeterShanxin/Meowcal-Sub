import { t, getUiLanguage, type UiLanguage } from "../i18n";
import { html, nothing, type TemplateResult } from "lit";
import type { LogLevel, NameCloudConfig, NamesPatch, OcrEngine, UiSnapshot } from "./contracts";
import { icon } from "./icons";
import { gpuDetectionRow } from "./acceleration-row";
import { isUpdateAvailable } from "./update-state";
import { renderLogging } from "./logging-view";
import { renderShortcutSettings, type ShortcutConfig } from "./shortcut-settings";
import { profileOf, type Profile } from "./recognition";
import type { AppearancePreferences } from "./theme";
import { renderThemeSettings } from "./theme-settings-view";
import { renderAbout } from "./about-view";
import { renderHelp } from "./help-view";
import { recoveringEngine, settingsReadReason } from "./home-state";
import { renderEngine } from "./engine-settings-view";
import "./usage-statistics";
import "./name-cloud";
import { switchRow } from "./switch-row";
import { renderFindSubtitles, type FindSubtitlesActions } from "./find-subtitles-settings";
import {
  availableSections,
  renderSettingsNav,
  sectionLabel,
  type SettingsSection,
} from "./settings-sections";

type Recognition = "fast" | "balanced" | "accurate";

export interface SettingsActions extends FindSubtitlesActions {
  onUiLanguage(value: UiLanguage): void;
  onAppearance(next: AppearancePreferences): void;
  onSection(section: SettingsSection): void;
  onFeedback(): void;
  onLogLevel(level: LogLevel): void;
  onTranslationShortcuts(config: ShortcutConfig): void;
  onRecognition(value: Recognition): void;
  onAutomatic?(action: import("./automatic-profile").AutomaticAction): void;
  onOcrEngine(engine: OcrEngine): void;
  onGpuDetection(enabled: boolean): void;
  onProfile(profile: Profile): void;
  onNames(patch: NamesPatch): void;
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

function recognition(snapshot: UiSnapshot): Recognition {
  const config = snapshot.settings.translation.ocr;
  if (config.enableMultiPass || config.validationStrictness === "strict") return "accurate";
  if (!config.preprocessingEnabled || config.validationStrictness === "permissive") return "fast";
  return "balanced";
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
  automatic: "The source language determines the reader. Translation adapts to this PC.",
  compatibility: "Windows OCR and CPU translation, for graphics drivers that misbehave",
  custom: "Set under Advanced",
};

const koreanNote =
  "Automatic uses the Korean reader pack when installed. Otherwise it tries Windows OCR.";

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
        ?disabled=${recoveringEngine(snapshot)}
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
        ${gpuDetectionRow(ocr.gpuDetection, snapshot.settings.translation.localEngine.cpuOnly, actions.onGpuDetection)}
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

function renderGeneral(snapshot: UiSnapshot, actions: SettingsActions): TemplateResult {
  return html`
    <div class="list">
      <label class="list-row">
        <span
          ><strong>${t("App language")}</strong
          ><small id="app-language-detail"
            >${settingsReadReason(snapshot) || t("Applies immediately. Subtitle languages stay unchanged.")}</small
          ></span
        >
        <select
          class="select compact"
          aria-label=${t("App language")}
          aria-describedby=${snapshot.settingsRead !== "ready" ? "app-language-detail" : nothing}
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
  `;
}

function renderNames(snapshot: UiSnapshot, actions: SettingsActions): TemplateResult {
  const { keepNames, nameCloud } = snapshot.settings.translation;
  // Cloud detection needs the native key store, so the browser preview leaves it out.
  const cloud = keepNames && !window.TauriBridge.isBrowserMode();
  return html`
    <h2 class="group-label">${t("Names")}</h2>
    <div class="list">
      ${switchRow(
        t("Keep names consistent"),
        t("For Chinese and English subtitles"),
        keepNames,
        (keepNames) => actions.onNames({ keepNames }),
      )}
      ${
        cloud
          ? switchRow(
              t("Improve name recognition with cloud AI"),
              t("With a saved key, sends recent text to your provider."),
              nameCloud.enabled,
              (enabled) => actions.onNames({ nameCloud: { ...nameCloud, enabled } }),
              undefined,
              false,
              t("Beta"),
            )
          : nothing
      }
      ${
        cloud && nameCloud.enabled
          ? html`<meowcal-name-cloud
              .config=${nameCloud}
              @name-cloud-change=${(event: CustomEvent<NameCloudConfig>) =>
                actions.onNames({ nameCloud: event.detail })}
            ></meowcal-name-cloud>`
          : nothing
      }
    </div>
  `;
}

function renderTranslation(snapshot: UiSnapshot, actions: SettingsActions): TemplateResult {
  return html`
    <div class="list">${renderProfile(snapshot, actions)}</div>
    ${renderFindSubtitles(snapshot, actions)}
    <h2 class="group-label">${t("What to translate")}</h2>
    <div class="list">
      ${switchRow(
        t("Translate any text"),
        t("Pages, apps, and games, not just subtitles"),
        snapshot.settings.translation.translateAllOcrText,
        actions.onTranslateAllOcrText,
      )}
    </div>
    ${renderNames(snapshot, actions)}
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
    ${renderAdvanced(snapshot, actions)}
  `;
}

function renderSection(
  snapshot: UiSnapshot,
  section: SettingsSection,
  actions: SettingsActions,
): TemplateResult {
  const locked = snapshot.settingsRead !== "ready";
  const controls = (content: TemplateResult) =>
    html`<fieldset
      class="settings-controls"
      aria-describedby=${locked ? (section === "general" ? "app-language-detail" : "settings-lock") : nothing}
      ?disabled=${locked}
    >
      ${content}
    </fieldset>`;
  switch (section) {
    case "general":
      return controls(renderGeneral(snapshot, actions));
    case "translation":
      return controls(renderTranslation(snapshot, actions));
    case "shortcuts":
      return snapshot.shortcuts
        ? controls(
            renderShortcutSettings(
              snapshot.shortcuts,
              snapshot.shortcutError,
              snapshot.shortcutSaving ?? false,
              actions.onTranslationShortcuts,
            ),
          )
        : html``;
    case "engine":
      return renderEngine(snapshot, actions);
    case "privacy":
      return html`<meowcal-usage surface="settings"></meowcal-usage>`;
    case "logs":
      return controls(
        html`${renderLogging(snapshot.settings.logging.level, actions.onLogLevel)}
        ${renderDeveloper(snapshot, actions)}`,
      );
    case "help":
      return controls(renderHelp());
    case "about":
      return renderAbout(snapshot, actions);
  }
}

export function renderSettings(
  snapshot: UiSnapshot,
  section: SettingsSection,
  actions: SettingsActions,
): TemplateResult {
  const sections = availableSections(Boolean(snapshot.shortcuts));
  const shown = sections.includes(section) ? section : "general";
  return html`
    <main class="screen" aria-labelledby="settings-title">
      <div class="page settings-page">
        <header class="page-head">
          <h1 id="settings-title" tabindex="-1">${t("Settings")}</h1>
        </header>
        <div class="settings-side">
          ${renderSettingsNav(sections, shown, isUpdateAvailable(snapshot.update), actions.onSection)}
        </div>
        <section class="settings-pane" aria-label=${sectionLabel(shown)}>
          ${snapshot.settingsRead !== "ready" && shown !== "privacy" && shown !== "general" ? html`<p id="settings-lock">${settingsReadReason(snapshot)}</p>` : nothing}
          ${renderSection(snapshot, shown, actions)}
        </section>
      </div>
    </main>
  `;
}
