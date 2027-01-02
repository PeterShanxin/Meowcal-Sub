import {
  html,
  nothing,
  type ReactiveController,
  type ReactiveControllerHost,
  type TemplateResult,
} from "lit";
import { t } from "../i18n";
import { icon } from "./icons";
import type { UsageStatus } from "./usage-statistics";
import "./usage-statistics";
import "../styles/usage-consent.css";

const faces = ["(•ᴗ•)", "(˶ᵔ ᵕ ᵔ˶)", "(｡•́‿•̀｡)", "(づ ◕‿◕)づ", "(≧▽≦)", "(✧ω✧)"];

interface Setup extends ReactiveControllerHost {
  step: string;
  existingEngine: boolean;
}

/**
 * The question of Setup's last step, whether to share statistics. Only its two
 * answers change sharing.
 */
export class UsageConsent implements ReactiveController {
  private state: "none" | "loading" | "asking" | "saving" | "failed" = "none";
  private reached = false;

  constructor(
    private readonly setup: Setup,
    private readonly answered: () => Promise<void>,
  ) {
    setup.addController(this);
  }

  /** Whether the question, or the wait for it, takes the place of the usual last button. */
  get due(): boolean {
    return this.state !== "none";
  }

  hostConnected(): void {}

  hostUpdate(): void {
    const last = this.setup.step === "ready" && !this.setup.existingEngine;
    if (last && !this.reached && !window.TauriBridge.isBrowserMode()) void this.ask();
    if (!last) this.state = "none";
    this.reached = last;
  }

  /** Home asks instead when the status cannot be read. */
  private async ask(): Promise<void> {
    this.state = "loading";
    const status = await window.TauriBridge.invoke<UsageStatus>("usage_status", {
      prompt: true,
    }).catch(() => null);
    if (this.state === "loading") this.to(status?.available && status.ask ? "asking" : "none");
  }

  private async answer(enabled: boolean): Promise<void> {
    if (this.state !== "asking" && this.state !== "failed") return;
    this.to("saving");
    try {
      await window.TauriBridge.invoke("usage_choose", { enabled });
    } catch {
      this.to("failed");
      return;
    }
    // The answer is durable even if closing the wizard fails. The regular
    // Open app button then lets the user retry without saving consent twice.
    this.to("none");
    await this.answered();
  }

  private to(state: typeof this.state): void {
    this.state = state;
    this.setup.requestUpdate();
  }

  question(): TemplateResult | typeof nothing {
    if (!this.due || this.state === "loading") return nothing;
    return html`<section class="usage-consent" aria-labelledby="usage-consent-title">
      <div class="usage-consent-copy">
        <h2 id="usage-consent-title">${t("Help improve features and performance?")}</h2>
        <p>
          ${t(
            "When on, it sends performance, error, language and theme data to get faster and fix issues. No subtitles, translations or screenshots. We’ll announce changes. Turn it off anytime.",
          )}
          <meowcal-usage surface="details"></meowcal-usage>
        </p>
        ${
          this.state === "failed"
            ? html`<p role="alert">${t("Couldn’t save your choice. Try again.")}</p>`
            : nothing
        }
      </div>
      <div class="usage-plea">
        <span>${t("Pretty please?")}</span>
        <span class="usage-faces" aria-hidden="true">
          ${faces.map((face) => html`<span>${face}</span>`)}
        </span>
      </div>
    </section>`;
  }

  /** Both answers also finish Setup. */
  answers(): TemplateResult {
    if (this.state === "loading") return html`<span></span>`;
    const saving = this.state === "saving";
    return html`<div class="usage-answers">
      <button
        class="secondary-button"
        type="button"
        ?disabled=${saving}
        @click=${() => void this.answer(false)}
      >
        ${t("No thanks")}
      </button>
      <button
        class="primary-button compact"
        type="button"
        aria-label=${t("Sure, turn on usage statistics")}
        ?disabled=${saving}
        @click=${() => void this.answer(true)}
      >
        ${t("Sure")} ${icon("arrow-right")}
      </button>
    </div>`;
  }
}
