import { LocaleController } from "../i18n/lit-controller";
import { t } from "../i18n";
import { LitElement, html, nothing } from "lit";
import { customElement, query, state } from "lit/decorators.js";
import { AppController } from "./app-controller";
import { engineNeedsWindows } from "./store-repair";
import { renderAppearance } from "./appearance-view";
import type { AppScreen, IconName, UiSnapshot } from "./contracts";
import { openWindowsSettings, runMessageAction } from "./message-action";
import { describeError, errorMessage } from "./error-copy";
import { deriveHomePresentation } from "./home-state";
import { homeActions, openThemes } from "./home-actions";
import { promptTurn } from "./prompt-turn";
import { renderHome, renderToastMessage } from "./home-view";
import { icon } from "./icons";
import { toastMessage } from "./toast-message";
import { settingsActions } from "./settings-actions";
import { reopenAction } from "./settings-recovery-state";
import { renderAccelerationOffer } from "./acceleration-offer";
import "./feature-tour";
import type { FeatureTour } from "./feature-tour";
import { dueTour, GUIDES_OPENED_KEY, type TourName } from "./feature-tour-state";
import { shownFamily } from "./theme";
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

  private offerTour(): void {
    const due = dueTour(this.snapshot);
    if (!due || !promptTurn.free(due) || this.querySelector("dialog[open]")) return;
    promptTurn.take(due);
    void this.tour?.open(due);
  }

  /** From the end of a tour: every feature in one list, and no more tours unasked. */
  private showFeatures(): void {
    localStorage.setItem(GUIDES_OPENED_KEY, "1");
    this.settingsSection = "help";
    this.controller.setScreen("settings");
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

  private openRepair(): void {
    if (engineNeedsWindows(this.snapshot)) return void openWindowsSettings(this.controller);
    void this.querySelector<RepairDialog>("meowcal-repair")?.open();
  }

  private renderScreen() {
    const snapshot = this.snapshot;
    if (snapshot.screen === "appearance") {
      const locked = snapshot.settingsRead !== "ready";
      return renderAppearance(
        snapshot.settings,
        shownFamily(locked ? null : snapshot.settings.appearance),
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
    return renderHome(
      snapshot,
      presentation,
      homeActions(this.controller, presentation, {
        app: this,
        tour: () => this.tour,
        setSection: (section) => (this.settingsSection = section),
        showFeedback: () => this.showFeedback(true),
        openRepair: () => this.openRepair(),
      }),
    );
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
        @show-themes=${() => openThemes({ app: this, setSection: (section) => (this.settingsSection = section) }, this.controller)}
        @prompts-settled=${() => this.requestUpdate()}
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
        .fromHome=${this.snapshot.screen === "home"}
        @show-features=${this.showFeatures}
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
