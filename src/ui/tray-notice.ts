import { LitElement, html } from "lit";
import { customElement, query } from "lit/decorators.js";
import { LocaleController } from "../i18n/lit-controller";
import { t } from "../i18n";
import { brandLogo, icon } from "./icons";
import { ListenerGroup } from "./listener-group";
import { showModalFrom } from "./motion";
import "../styles/tray-notice.css";

/**
 * Says, the first time the window is closed, that the app stays in the tray.
 * The native side decides when that is and keeps the window open for it. The
 * next close hides the window, so Keep running simply closes it again.
 */
@customElement("meowcal-tray-notice")
export class TrayNotice extends LitElement {
  @query("dialog") private dialog!: HTMLDialogElement;
  private listeners?: ListenerGroup;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  connectedCallback(): void {
    super.connectedCallback();
    this.listeners = new ListenerGroup();
    void this.listeners.listen([
      window.TauriBridge.event.listen("explain-tray", () => this.open()),
    ]);
  }

  disconnectedCallback(): void {
    this.listeners?.dispose();
    super.disconnectedCallback();
  }

  private open(): void {
    if (this.dialog.open) return;
    showModalFrom(this.dialog, document.querySelector(".titlebar-close"));
    this.querySelector<HTMLElement>(".primary-button")?.focus();
  }

  private keepRunning(): void {
    this.dialog.close();
    void window.TauriBridge.windowControls?.close();
  }

  protected render() {
    return html`<dialog
      class="feedback-confirm tray-notice"
      aria-labelledby="tray-notice-title"
      aria-describedby="tray-notice-body"
    >
      <header class="feedback-header">
        <h2 id="tray-notice-title">${t("Meowcal Sub keeps running")}</h2>
      </header>
      <div class="tray-picture" aria-hidden="true">
        <div class="tray-flyout"><i></i><span>${brandLogo()}</span><i></i></div>
        <div class="tray-bar"><span>${icon("chevron-up")}</span><i></i><i></i><b></b></div>
      </div>
      <div class="feedback-confirm-body" id="tray-notice-body">
        <p>
          ${t("To open this window again, click the Meowcal Sub icon at the right end of the taskbar. It may be behind the ^ arrow.")}
        </p>
        <p>${t("To close the app completely, right-click the icon and choose Quit.")}</p>
      </div>
      <footer>
        <button
          type="button"
          class="secondary-button"
          @click=${() => void window.TauriBridge.invoke("quit_app")}
        >
          ${t("Quit Meowcal Sub")}
        </button>
        <button type="button" class="primary-button compact" @click=${this.keepRunning}>
          ${t("Keep running")}
        </button>
      </footer>
    </dialog>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "meowcal-tray-notice": TrayNotice;
  }
}
