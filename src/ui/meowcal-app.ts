import { LocaleController } from "../i18n/lit-controller";
import { t } from "../i18n";
import { LitElement, html, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { AppController } from "./app-controller";
import { renderAppearance } from "./appearance-view";
import type { AppScreen, HomePresentation, IconName, UiSnapshot } from "./contracts";
import { describeError, type MessageAction, type MessagePresentation } from "./error-copy";
import { deriveHomePresentation } from "./home-state";
import { pickLanguage, renderHome, renderToastMessage } from "./home-view";
import { icon } from "./icons";
import { dismissalKey, profiles } from "./recognition";
import { renderSettings } from "./settings-view";
import { isUpdateAvailable } from "./update-state";
import type { SettingsSection } from "./settings-sections";
import "./meowcal-titlebar";
import "./feedback-dialog";
import "./repair-dialog";
import type { RepairDialog } from "./repair-dialog";
import type { FeedbackDialog } from "./feedback-dialog";
import { currentFault, requestPreview, type PreviewResult } from "./feedback-model";
import { AppearanceController, GreetingController, NavPillController } from "./shell-controllers";
import { APPEARANCE_EVENT } from "./theme";

@customElement("meowcal-app")
export class MeowcalApp extends LitElement {
  constructor() {
    super();
    new LocaleController(this);
    new AppearanceController(this, () =>
      this.snapshot?.settingsRead === "ready" ? this.snapshot.settings.appearance : null,
    );
    new NavPillController(this);
    new GreetingController(this);
  }
  @state() private snapshot!: UiSnapshot;
  @state() private settingsSection: SettingsSection = "general";
  @state() private retryingSettings = false;
  private editingFeedback = false;
  private fault: {
    code: string;
    identity: string;
    token?: string;
    preview: PreviewResult | null;
  } | null = null;
  private controller = new AppController(
    (snapshot) => {
      this.snapshot = snapshot;
      const next = currentFault(snapshot);
      if (!next) this.fault = null;
      else if (next.identity !== this.fault?.identity || next.code !== this.fault.code) {
        this.fault = {
          ...next,
          preview: this.editingFeedback ? null : requestPreview(next.code, next.token),
        };
      }
    },
    undefined,
    () => this.openRepair(),
  );
  private focusRefresh = () => void this.controller.refresh();

  protected createRenderRoot(): HTMLElement | DocumentFragment {
    return this;
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.snapshot = this.controller.current();
    window.addEventListener("focus", this.focusRefresh);
    void this.controller.initialize();
  }

  disconnectedCallback(): void {
    window.removeEventListener("focus", this.focusRefresh);
    this.controller.dispose();
    super.disconnectedCallback();
  }

  protected updated(changed: Map<PropertyKey, unknown>): void {
    const offer = this.querySelector<HTMLDialogElement>("#acceleration-offer");
    if (offer && this.snapshot.accelerationOffer !== undefined && !offer.open) offer.showModal();
    else if (offer?.open && this.snapshot.accelerationOffer === undefined) offer.close();
    const previous = changed.get("snapshot") as UiSnapshot | undefined;
    if (previous && previous.screen !== this.snapshot.screen) {
      this.querySelector<HTMLElement>("h1")?.focus();
    }
  }

  private async runPrimary(presentation: HomePresentation): Promise<void> {
    switch (presentation.action) {
      case "repair":
        this.openRepair();
        break;
      case "setup":
        await this.controller.openSetup();
        break;
      case "installOcr":
        await this.controller.installOcr();
        break;
      case "selectRegion":
        await this.controller.selectRegion();
        break;
      case "start":
        await this.controller.start(this.snapshot.settings.findSubtitles ? "find" : "drawn");
        break;
      case "stop":
        await this.controller.stop();
        break;
    }
  }

  private openRepair(): void {
    void this.querySelector<RepairDialog>("meowcal-repair")?.open();
  }

  private async stopAndRepair() {
    if (this.snapshot.running) await this.controller.stop();
    if (!this.snapshot.running) this.openRepair();
  }

  private async reinstallReader(): Promise<void> {
    if (this.snapshot.running) await this.controller.stop();
    if (!this.snapshot.running) await this.controller.installOcr(true);
  }

  private runMessageAction(action: MessageAction): void {
    this.controller.dismissMessage();
    if (action === "selectRegion") void this.controller.selectRegion();
    else if (action === "reinstallReader") void this.reinstallReader();
    else void this.stopAndRepair();
  }

  private renderScreen() {
    const snapshot = this.snapshot;
    if (snapshot.screen === "appearance") {
      return renderAppearance(snapshot.settings, snapshot.settingsRead !== "ready", {
        onFontSize: (fontSize) => void this.controller.updateOverlay({ fontSize }),
        onLightBackground: (lightBackground) =>
          void this.controller.updateOverlay({ lightBackground }),
        onPlateOpacity: (plateOpacity) => void this.controller.updateOverlay({ plateOpacity }),
        onPlateInitialPosition: (plateInitialPosition) =>
          void this.controller.updateOverlay({ plateInitialPosition }),
      });
    }
    if (snapshot.screen === "settings") {
      return renderSettings(snapshot, this.settingsSection, {
        onUiLanguage: (value) => void this.controller.setUiLanguage(value),
        onSection: (section) => (this.settingsSection = section),
        onFeedback: () => this.showFeedback(false),
        onLogLevel: (level) => void this.controller.setLogLevel(level),
        onTranslationShortcuts: (config) => void this.controller.shortcuts.save(config),
        onRecognition: (value) => void this.controller.setRecognitionPreset(value),
        onOcrEngine: (engine) => void this.controller.setRecognition({ engine }),
        onProfile: (profile) => void this.controller.setRecognition(profiles[profile]),
        onNames: (patch) => void this.controller.setNames(patch),
        onTranslateAllOcrText: (enabled) => void this.controller.setTranslateAllOcrText(enabled),
        onAutomatic: (action) => void this.controller.automatic.run(action),
        onRepair: () => this.openRepair(),
        onTest: () => void this.controller.testTranslation(),
        onDeveloper: (enabled) => this.controller.setDeveloperMode(enabled),
        onShowInScreenCapture: (enabled) => void this.controller.setShowInScreenCapture(enabled),
        onDiagnostics: (showDiagnostics) => void this.controller.updateOverlay({ showDiagnostics }),
        onCheckUpdates: () => void this.controller.checkForUpdates(),
        onInstallUpdate: () => void this.controller.installUpdate(),
        onCpuOnly: (enabled) => void this.controller.setCpuOnly(enabled),
        onAppearance: (appearance) => {
          void this.controller.updatePreference("appearance", appearance);
          void window.TauriBridge.event.emit(APPEARANCE_EVENT, appearance);
        },
        onAutoCheckUpdates: (enabled) =>
          void this.controller.updatePreference("autoCheckUpdates", enabled),
      });
    }

    const presentation = deriveHomePresentation(snapshot);
    return renderHome(snapshot, presentation, {
      onSwap: () => void this.controller.setLanguage("swap"),
      onLanguage: (side, value) => void pickLanguage(this, this.controller, side, value),
      onPrimary: () => void this.runPrimary(presentation),
      onInstallReader: () => void this.controller.installOcr(true),
      onDismissReader: () => {
        localStorage.setItem(dismissalKey(snapshot.settings.sourceLanguage), "1");
        this.requestUpdate();
      },
      onHintAcknowledged: () => this.requestUpdate(),
      onStartSaved: () => void this.controller.start("last"),
      onFindSubtitles: (enabled) => void this.controller.updatePreference("findSubtitles", enabled),
      onReport: () => this.showFeedback(true),
      onStopAndRepair: () => void this.stopAndRepair(),
    });
  }

  private navButton(screen: AppScreen, label: string, glyph: IconName, hasIndicator = false) {
    const selected = this.snapshot.screen === screen;
    return html`
      <button
        type="button"
        class=${selected ? "nav-button selected" : "nav-button"}
        aria-current=${selected ? "page" : nothing}
        @click=${() => this.controller.setScreen(screen)}
      >
        ${icon(glyph)}<span>${label}</span>
        ${
          hasIndicator
            ? html`<span
                class="nav-indicator"
                role="status"
                aria-label=${t("Update available")}
              ></span>`
            : nothing
        }
      </button>
    `;
  }

  private showFeedback(reportError: boolean): void {
    this.editingFeedback = true;
    const fault = reportError ? this.fault : null;
    const code = reportError ? (fault?.code ?? "APP_ERROR") : null;
    void this.querySelector<FeedbackDialog>("meowcal-feedback")?.open(
      code,
      fault?.preview ?? requestPreview(code, fault?.token),
    );
  }

  private feedbackClosed(): void {
    this.editingFeedback = false;
    // Keep the snapshot being edited usable while newer faults arrive.
    if (this.fault && !this.fault.preview)
      this.fault.preview = requestPreview(this.fault.code, this.fault.token);
  }

  private async retrySettings(event: Event): Promise<void> {
    const button = event.currentTarget as HTMLButtonElement;
    this.retryingSettings = true;
    try {
      await this.controller.refresh();
    } finally {
      this.retryingSettings = false;
      await this.updateComplete;
      if (document.activeElement === document.body) {
        (button.isConnected ? button : this.querySelector<HTMLElement>("main h1"))?.focus();
      }
    }
  }

  private renderMessage() {
    const { error, notice, settingsRead, settingsSave } = this.snapshot;
    if (!error && settingsRead === "error") {
      return html`<div class="toast error" role="alert">
        ${icon("alert")}
        <span class="toast-message"
          >${this.retryingSettings ? t("Loading settings…") : t("Couldn’t load settings. Check the app connection and try again.")}</span
        >
        <button
          class="secondary-button"
          type="button"
          ?disabled=${this.retryingSettings}
          @click=${this.retrySettings}
        >
          ${t("Try again")}
        </button>
      </div>`;
    }
    const unsaved = !error && settingsSave.kind === "error";
    if (!error && !notice && !unsaved) return nothing;
    const message: MessagePresentation = error
      ? describeError(error)
      : {
          text: unsaved
            ? t("Changes aren’t saved. Retry to keep your settings.")
            : t(notice ?? "", this.snapshot.noticeParameters),
          action: null,
        };
    // A notice published while work is still running describes that work.
    const working = !error && this.snapshot.busy !== "idle";
    const failed = Boolean(error || unsaved);
    const glyph = failed ? icon("alert") : working ? icon("spinner", "spin") : icon("check-circle");
    return html`
      <div class=${failed ? "toast error" : "toast notice"} role=${failed ? "alert" : "status"}>
        ${glyph} ${renderToastMessage(message.text, this.snapshot)}
        ${failed ? html`<button type="button" class="link-button feedback-error" @click=${() => this.showFeedback(true)}>${t("Report error")}</button>` : nothing}
        ${
          unsaved
            ? html`<button
                type="button"
                class="secondary-button"
                title=${settingsSave.kind === "error" ? describeError(settingsSave.message).text : nothing}
                @click=${() => void this.controller.saveSettings()}
              >
                ${t("Retry save")}
              </button>`
            : nothing
        }
        ${
          message.action
            ? html`<button
                type="button"
                class="link-button"
                @click=${() => this.runMessageAction(message.action!.kind)}
              >
                ${message.action.kind === "repair" && this.snapshot.running ? t("Stop and repair") : t(message.action.label)}
              </button>`
            : nothing
        }
        ${
          !unsaved
            ? html`<button
                type="button"
                class="toast-dismiss"
                aria-label=${t("Dismiss")}
                @click=${() => this.controller.dismissMessage()}
              >
                ${icon("close")}
              </button>`
            : nothing
        }
      </div>
    `;
  }

  protected render() {
    if (!this.snapshot) return nothing;
    return html`
      <div class="app-frame" @readers-changed=${this.focusRefresh}>
        <meowcal-titlebar
          label=${t("Meowcal Sub")}
          .onFeedback=${() => this.showFeedback(false)}
        ></meowcal-titlebar>
        ${this.renderScreen()}
        <nav class="app-nav" aria-label=${t("Main navigation")}>
          <div class="nav-track">
            <span class="nav-pill" aria-hidden="true"></span>
            ${this.navButton("home", t("Home"), "home")}
            ${this.navButton("appearance", t("Subtitle style"), "subtitles")}
            ${this.navButton("settings", t("Settings"), "gear", isUpdateAvailable(this.snapshot.update))}
          </div>
        </nav>
        ${this.renderMessage()}
      </div>
      <dialog
        class="feedback-dialog"
        id="acceleration-offer"
        aria-labelledby="acceleration-title"
        @cancel=${(event: Event) => {
          event.preventDefault();
          this.controller.automatic.decide("skip");
        }}
      >
        <header class="feedback-header">
          <h2 id="acceleration-title">${t("Use on-device acceleration?")}</h2>
        </header>
        <div class="feedback-fields">
          <p>
            ${t("Download the optional accelerator ({size} MiB) to test translation speed. If you skip, you can install it later in Settings → Check & Repair.", { size: this.snapshot.accelerationOffer ?? 0 })}
          </p>
        </div>
        <footer class="feedback-footer">
          <div class="feedback-footer-row">
            <button
              class="secondary-button"
              type="button"
              @click=${() => this.controller.automatic.decide("skip")}
            >
              ${t("Skip and translate")}
            </button>
            <button
              class="primary-button compact"
              type="button"
              @click=${() => this.controller.automatic.decide("download")}
            >
              ${t("Download and translate")}
            </button>
          </div>
        </footer>
      </dialog>
      <meowcal-repair
        .snapshot=${this.snapshot}
        .installRecognitionLanguage=${() => this.controller.installRecognitionLanguage()}
        .refreshAutomatic=${() => this.controller.automatic.refresh()}
        @repair-complete=${(event: CustomEvent<Set<string>>) => {
          this.focusRefresh();
          this.controller.publish({ damagedPacks: event.detail });
        }}
        @setup-needed=${() => void this.controller.openSetup()}
      ></meowcal-repair>
      <meowcal-feedback
        .logLevel=${this.snapshot.settings.logging.level}
        @feedback-closed=${this.feedbackClosed}
      ></meowcal-feedback>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "meowcal-app": MeowcalApp;
  }
}
