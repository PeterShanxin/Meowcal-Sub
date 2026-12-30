import { LocaleController } from "../i18n/lit-controller";
import { t } from "../i18n";
import { LitElement, html, nothing } from "lit";
import { customElement, query, state } from "lit/decorators.js";
import { AppController } from "./app-controller";
import { locateEngineFolder, repairEngineFolder } from "./engine-status-controller";
import { engineNeedsWindows } from "./store-repair";
import { renderAppearance } from "./appearance-view";
import type { AppScreen, HomePresentation, IconName, UiSnapshot } from "./contracts";
import { openWindowsSettings, runMessageAction } from "./message-action";
import { describeError, errorMessage } from "./error-copy";
import { deriveHomePresentation } from "./home-state";
import { pickLanguage, renderHome, renderToastMessage } from "./home-view";
import { icon } from "./icons";
import { dismissalKey } from "./recognition";
import { toastMessage } from "./toast-message";
import { FIND_SETTING_SELECTOR } from "./find-subtitles-settings";
import { settingsActions } from "./settings-actions";
import { reopenAction } from "./settings-recovery-state";
import { renderAccelerationOffer } from "./acceleration-offer";
import "./feature-tour";
import type { FeatureTour } from "./feature-tour";
import { dueTour, tourSeen, type TourName } from "./feature-tour-state";
import { renderSettings } from "./settings-view";
import { isUpdateAvailable } from "./update-state";
import type { SettingsSection } from "./settings-sections";
import "./meowcal-titlebar";
import "./feedback-dialog";
import "./repair-dialog";
import "./tray-notice";
import type { RepairDialog } from "./repair-dialog";
import type { FeedbackDialog } from "./feedback-dialog";
import { currentFault, requestPreview, type PreviewResult } from "./feedback-model";
import { AppearanceController, GreetingController, NavPillController } from "./shell-controllers";
import { TrayController } from "./tray-controller";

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
    new TrayController(this, this.controller);
  }
  @state() private snapshot!: UiSnapshot;
  @state() private settingsSection: SettingsSection = "general";
  @state() private retryingSettings = false;
  @query("meowcal-feedback") private feedback!: FeedbackDialog | null;
  @query("meowcal-feature-tour") private tour!: FeatureTour | null;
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
    () => void runMessageAction(this, this.controller, () => this.openRepair()),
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

  /** Runs after every update and when a tour closes, so a second due tour follows the first. */
  private offerTour(): void {
    const due = dueTour(this.snapshot);
    if (due && !this.querySelector("dialog[open]")) void this.tour?.open(due);
  }

  /** The first press explains finding and offers it; later ones open its setting. */
  private chooseFinding(event: Event): void {
    if (this.snapshot.settings.findSubtitles || tourSeen("find")) void this.openFindSetting();
    else
      void this.tour?.open(
        "find",
        event.currentTarget as Element,
        () => void this.openFindSetting(),
      );
  }

  private async openFindSetting(): Promise<void> {
    this.settingsSection = "translation";
    this.controller.setScreen("settings");
    await this.updateComplete;
    const control = this.querySelector<HTMLElement>(FIND_SETTING_SELECTOR);
    control?.scrollIntoView({ block: "center" });
    control?.focus();
  }

  protected updated(changed: Map<PropertyKey, unknown>): void {
    this.offerTour();
    const offer = this.querySelector<HTMLDialogElement>("#acceleration-offer");
    if (offer && this.snapshot.accelerationOffer !== undefined && !offer.open) offer.showModal();
    else if (offer?.open && this.snapshot.accelerationOffer === undefined) offer.close();
    const previous = changed.get("snapshot") as UiSnapshot | undefined;
    if (this.snapshot.screen === "settings" && changed.has("settingsSection"))
      this.querySelector<HTMLElement>(".screen")?.scrollTo(0, 0);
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
        return this.controller.openSetup();
      case "repairFolder":
        return repairEngineFolder(this.controller);
      case "installOcr":
        return this.controller.installOcr();
      case "selectRegion":
        return this.controller.selectRegion();
      case "start":
        await this.controller.start(this.snapshot.settings.findSubtitles ? "find" : "drawn");
        break;
      case "stop":
        return this.controller.stop();
    }
  }

  private openRepair(): void {
    if (engineNeedsWindows(this.snapshot)) return void openWindowsSettings(this.controller);
    void this.querySelector<RepairDialog>("meowcal-repair")?.open();
  }

  private async stopAndRepair() {
    if (this.snapshot.running) await this.controller.stop();
    if (!this.snapshot.running) this.openRepair();
  }

  private renderScreen() {
    const snapshot = this.snapshot;
    if (snapshot.screen === "appearance") {
      const locked = snapshot.settingsRead !== "ready";
      return renderAppearance(
        snapshot.settings,
        locked,
        (patch) => void this.controller.updateOverlay(patch),
      );
    }
    if (snapshot.screen === "settings") {
      return renderSettings(
        snapshot,
        this.settingsSection,
        settingsActions(this.controller, {
          setSection: (section) => (this.settingsSection = section),
          showFeedback: () => this.showFeedback(false),
          openRepair: () => this.openRepair(),
          showTour: (event) => void this.tour?.open("find", event.currentTarget as Element),
        }),
      );
    }

    const presentation = deriveHomePresentation(snapshot);
    return renderHome(snapshot, presentation, {
      onSwap: () => void this.controller.setLanguage("swap"),
      onLanguage: (side, value) => void pickLanguage(this, this.controller, side, value),
      onPrimary: () => void this.runPrimary(presentation),
      onLocate: () => void locateEngineFolder(this.controller),
      onInstallReader: () => void this.controller.installOcr(true),
      onDismissReader: () => {
        localStorage.setItem(dismissalKey(snapshot.settings.sourceLanguage), "1");
        this.requestUpdate();
      },
      onHintAcknowledged: () => this.requestUpdate(),
      onError: (error) => this.controller.publish({ error }),
      onStartSaved: () => void this.controller.start("last"),
      onChooseFinding: (event) => this.chooseFinding(event),
      onFinding: (automatic, origin) => {
        // The first time, the tour explains finding and turns it on.
        if (automatic && !tourSeen("find")) void this.tour?.open("find", origin);
        else void this.controller.updatePreference("findSubtitles", automatic);
      },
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

  private showFeedback(reportError: boolean, repairCode?: string): void {
    this.editingFeedback = true;
    const fault = reportError && !repairCode ? this.fault : null;
    const code = reportError ? (repairCode ?? fault?.code ?? "APP_ERROR") : null;
    void this.feedback?.open(code, fault?.preview ?? requestPreview(code, fault?.token));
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

  private async keepSettings(reopen: ReturnType<typeof reopenAction>): Promise<void> {
    if (!reopen) return this.controller.saveSettings();
    await reopen.run().catch((error) => this.controller.publish({ error: errorMessage(error) }));
  }

  private renderMessage() {
    const { error, settingsRead, settingsSave } = this.snapshot;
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
    // Every save of such a run fails, so another try would too.
    const reopen = unsaved ? reopenAction(this.snapshot.settingsRecovery) : null;
    const message = toastMessage(this.snapshot);
    if (!message) return this.feedback?.renderMessage() ?? nothing;
    // A notice published while work is still running describes that work.
    const working = !error && this.snapshot.busy !== "idle";
    const failed = Boolean(error || unsaved || message.action);
    const tone = !failed ? "notice" : unsaved && settingsSave.inUse ? "warning" : "error";
    const glyph = failed ? icon("alert") : working ? icon("spinner", "spin") : icon("check-circle");
    return html`
      <div class="toast ${tone}" role=${failed ? "alert" : "status"}>
        ${glyph} ${renderToastMessage(message.text, this.snapshot)}
        ${error || unsaved ? html`<button type="button" class="link-button feedback-error" @click=${() => this.showFeedback(true)}>${t("Report error")}</button>` : nothing}
        ${
          unsaved
            ? html`<button
                type="button"
                class="secondary-button"
                title=${settingsSave.kind === "error" ? describeError(settingsSave.message).text : nothing}
                @click=${() => void this.keepSettings(reopen)}
              >
                ${reopen?.label ?? t("Retry save")}
              </button>`
            : nothing
        }
        ${
          message.action
            ? html`<button
                type="button"
                class="link-button"
                @click=${() => void runMessageAction(this, this.controller, () => this.openRepair(), message.action!.kind)}
              >
                ${message.action.kind === "repair" && this.snapshot.running ? t("Stop and repair") : t(message.action.label)}
              </button>`
            : nothing
        }
        ${
          !unsaved || reopen
            ? html`<button
                type="button"
                class="toast-dismiss"
                aria-label=${t("Dismiss")}
                @click=${() => (reopen ? this.controller.publish({ settingsSave: { kind: "idle" } }) : this.controller.dismissMessage())}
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
      <div
        class="app-frame"
        @readers-changed=${this.focusRefresh}
        @show-tour=${(event: CustomEvent<{ tour: TourName; origin: Element }>) =>
          void this.tour?.open(event.detail.tour, event.detail.origin)}
      >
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
      ${renderAccelerationOffer(this.snapshot, this.controller)}
      <meowcal-repair
        .snapshot=${this.snapshot}
        .installRecognitionLanguage=${() => this.controller.installRecognitionLanguage()}
        .refreshAutomatic=${() => this.controller.automatic.refresh()}
        @repair-complete=${(event: CustomEvent<{ damaged: Set<string>; success: boolean }>) => {
          this.focusRefresh();
          this.controller.publish({
            damagedPacks: event.detail.damaged,
            automaticFailure: undefined,
            ...(event.detail.success && { startFailure: undefined }),
          });
        }}
        @setup-needed=${() => void this.controller.openSetup()}
        @report-problem=${(event: CustomEvent<string>) => this.showFeedback(true, event.detail)}
      ></meowcal-repair>
      <meowcal-feature-tour
        .finding=${this.snapshot.settings.findSubtitles}
        @tour-closed=${() => this.offerTour()}
        .onEnable=${() => void this.controller.updatePreference("findSubtitles", true)}
      ></meowcal-feature-tour>
      <meowcal-feedback
        .logLevel=${this.snapshot.settings.logging.level}
        @feedback-message=${() => this.requestUpdate()}
        @feedback-resumed=${() => {
          this.editingFeedback = true;
          this.requestUpdate();
        }}
        @feedback-closed=${this.feedbackClosed}
      ></meowcal-feedback>
      <meowcal-tray-notice></meowcal-tray-notice>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "meowcal-app": MeowcalApp;
  }
}
