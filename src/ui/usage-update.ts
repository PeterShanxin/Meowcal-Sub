import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { showModalFrom } from "./motion";
import { promptTurn } from "./prompt-turn";
import { shownFamily } from "./theme";
import "../styles/usage-update.css";

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * For those who share under earlier terms: what the statistics gained. Only Agree adds
 * it, and later changes are then announced the same way. Until then the line stays on
 * Home, and sharing goes on as before.
 */
@customElement("meowcal-usage-update")
export class UsageUpdate extends LitElement {
  @state() private stage: "ask" | "leaving" | "gone" = "ask";
  @state() private saving = false;
  @state() private failed = false;
  private timer?: number;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  protected firstUpdated() {
    promptTurn.take("update");
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    window.clearTimeout(this.timer);
  }

  private async answer(enabled: boolean) {
    if (this.saving || this.stage !== "ask") return;
    this.saving = true;
    this.failed = false;
    try {
      await window.TauriBridge.invoke("usage_choose", { enabled });
      this.dialog.close();
      this.stage = reduced() ? "gone" : "leaving";
      this.timer = window.setTimeout(() => (this.stage = "gone"), 320);
    } catch {
      this.failed = true;
    } finally {
      this.saving = false;
    }
  }

  private get dialog() {
    return this.querySelector<HTMLDialogElement>(".usage-update-dialog")!;
  }

  private readonly showDetails = (event: Event) =>
    showModalFrom(this.dialog, event.currentTarget as HTMLElement);

  private alert() {
    return this.failed
      ? html`<span role="alert">${t("Couldn’t save your choice. Try again.")}</span>`
      : nothing;
  }

  private details() {
    return html`<dialog
      class="usage-dialog usage-update-dialog"
      aria-labelledby="usage-update-heading"
    >
      <header>
        <h2 id="usage-update-heading">${t("What’s new in the statistics")}</h2>
        <form method="dialog"><button class="quiet-button">${t("Close")}</button></form>
      </header>
      <div class="usage-details">
        <dl class="usage-category-list">
          <dt>${t("Missed subtitle lines")}</dt>
          <dd>${t("To miss fewer lines and make translation faster and more accurate")}</dd>
          <dt>${t("Theme in use")}</dt>
          <dd>${t("To refine the current themes and make better new ones")}</dd>
        </dl>
        <p>
          <span
            >${t(
              "As before, it’s all anonymous, with no subtitle text.\nWe’ll announce later changes like this. Turn sharing off anytime.",
            )}</span
          >
        </p>
        ${this.alert()}
        <div class="usage-update-actions">
          <button
            type="button"
            class="link-button"
            ?disabled=${this.saving}
            @click=${() => this.answer(false)}
          >
            ${t("Turn off sharing")}
          </button>
          <meowcal-usage surface="details" whole></meowcal-usage>
        </div>
      </div>
    </dialog>`;
  }

  protected render() {
    if (this.stage === "gone") return nothing;
    return html`<div
      class="invite-corner usage-update"
      data-stage=${this.stage}
      data-family-style=${shownFamily(null)}
    >
      <div class="invite-card">
        <p role="status">
          ${t("We refined the statistics you share.")}
          <button type="button" class="link-button" @click=${this.showDetails}>
            ${t("Details")}
          </button>
          ${this.alert()}
        </p>
        <button
          type="button"
          class="secondary-button compact"
          ?disabled=${this.saving}
          @click=${() => this.answer(true)}
        >
          ${t("Agree")}
        </button>
      </div>
      ${this.details()}
    </div>`;
  }
}
