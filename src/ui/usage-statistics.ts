import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { icon } from "./icons";
import { showModalFrom } from "./motion";
import "../styles/usage.css";

const expressions = ["(•ᴗ•)", "(˶ᵔ ᵕ ᵔ˶)", "(｡•́‿•̀｡)", "(づ ◕‿◕)づ", "(≧▽≦)", "(✧ω✧)"];

interface Status {
  available: boolean;
  enabled: boolean;
  ask: boolean;
}

function fields() {
  return [
    [
      "schema, summary",
      t(
        "Format version and a random code for this summary. A retry reuses the code so each session counts once.",
      ),
    ],
    ["sessions", t("Each row counts sessions with the same settings and results.")],
    ["version, arch", t("App version and processor type (x64 or ARM64).")],
    ["source, target", t("Subtitle language and translation language.")],
    [
      "profile, routing",
      t("Recognition mode and whether you chose it, it was the default, or the choice is unknown."),
    ],
    ["reader, fallback", t("Reader used and the first reason for switching readers, if any.")],
    ["backend", t("Which processor translated the subtitles (CPU, GPU, NPU or unknown).")],
    [
      "errorCounts",
      t(
        "Each session counts once per issue. We count only failed captures, display changes, recognition failures, translation failures, translation timeouts and failed overlay updates.",
      ),
    ],
    [
      "latency",
      t(
        "Counts by typical time to display a translation, in seconds. In order, under 0.5, 0.5–1, 1–2, 2–4, 4–8, 8 or more, and no timing.",
      ),
    ],
  ];
}

/** Consent lives outside the settings autosave queue. Merely opening the
 * preview never opts in, and only native code can construct a request. */
@customElement("meowcal-usage")
export class UsageStatistics extends LitElement {
  @property() surface: "home" | "setup" | "settings" = "settings";
  @state() private status?: Status;
  @state() private failed = false;
  @state() private saving = false;
  @state() private preview?: string | null;
  @state() private previewFailed = false;
  private generation = 0;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  protected firstUpdated() {
    void this.load();
  }

  private async load() {
    this.failed = false;
    try {
      this.status = window.TauriBridge.isBrowserMode()
        ? { available: false, enabled: false, ask: false }
        : await window.TauriBridge.invoke<Status>("usage_status", {
            prompt: this.surface !== "settings",
          });
    } catch {
      this.failed = true;
    }
  }

  private async choose(enabled: boolean) {
    if (this.saving || !this.status) return;
    this.saving = true;
    this.failed = false;
    try {
      await window.TauriBridge.invoke("usage_choose", { enabled });
      this.status = { ...this.status, enabled, ask: this.surface === "setup" };
    } catch {
      this.failed = true;
    } finally {
      this.saving = false;
    }
  }

  private async showPreview(event: Event) {
    const generation = ++this.generation;
    this.preview = undefined;
    this.previewFailed = false;
    const dialog = this.querySelector("dialog")!;
    showModalFrom(dialog, event.currentTarget as HTMLElement);
    try {
      const body = window.TauriBridge.isBrowserMode()
        ? null
        : await window.TauriBridge.invoke<string | null>("usage_preview");
      if (generation === this.generation) this.preview = body;
    } catch {
      if (generation === this.generation) this.previewFailed = true;
    }
  }

  private invitation() {
    return html`<span class="usage-invite">
      <span>${t("Pretty please?")}</span>
      <span class="usage-faces" aria-hidden="true">
        ${expressions.map((face) => html`<span>${face}</span>`)}
      </span>
    </span>`;
  }

  private dialog() {
    return html`<dialog class="usage-dialog" aria-labelledby="usage-heading">
      <header>
        <h2 id="usage-heading">${t("Usage summary")}</h2>
        <form method="dialog"><button class="quiet-button">${t("Close")}</button></form>
      </header>
      <div class="usage-details">
        <p>
          ${t("We group errors and delays by language and reader without device IDs.")}
          ${t("For example, frequent recognition errors in Japanese tell us which reader to test first.")}
        </p>
        <p>
          ${t("Only new sessions after you opt in count. We send a summary at most once a day.")}
          ${t("Turn this off anytime in Settings → Privacy.")}
        </p>
        <strong
          >${this.status?.enabled && this.status.available ? t("Your next summary") : t("Local preview only")}</strong
        >
        ${
          this.preview
            ? html`<pre dir="ltr">${this.preview}</pre>`
            : html`<p role="status">
                ${this.previewFailed ? t("Couldn’t prepare a preview.") : this.preview === undefined ? t("Preparing preview…") : t("No new sessions to share.")}
              </p>`
        }
        <dl>
          ${fields().map(
            ([name, detail]) =>
              html`<dt><code>${name}</code></dt>
                <dd>${detail}</dd>`,
          )}
        </dl>
        <p>
          ${t("Turning sharing off cancels pending sends. Local records stay available for feedback for 7 days. The service keeps daily totals for 13 months.")}
        </p>
      </div>
    </dialog>`;
  }

  protected render() {
    if (!this.status) {
      return this.failed && this.surface === "settings"
        ? html`<p role="alert">
            ${t("Couldn’t load your privacy settings.")}
            <button class="link-button" type="button" @click=${this.load}>${t("Try again")}</button>
          </p>`
        : nothing;
    }
    const { available, enabled, ask } = this.status;
    if ((!ask || !available) && this.surface !== "settings") return nothing;
    const home = this.surface === "home";
    return html`<div class="usage-panel">
      ${
        home
          ? html`<div class="usage-heading">
              <strong>${t("Help improve Meowcal Sub?")}</strong>${this.invitation()}
            </div>`
          : html`<div class="usage-heading">
              <label for="usage-switch"><strong>${t("Help improve Meowcal Sub?")}</strong></label>
              <input
                id="usage-switch"
                aria-describedby="usage-disclosure"
                type="checkbox"
                role="switch"
                class="switch"
                .checked=${live(enabled)}
                ?disabled=${this.saving || !available}
                @change=${(event: Event) => this.choose((event.target as HTMLInputElement).checked)}
              />
            </div>`
      }
      ${
        available
          ? this.surface === "settings"
            ? html`<p id="usage-disclosure">
                ${t("Share statistics on languages, readers, delays and errors.")}
                ${t("No subtitles, translations, screenshots, device IDs or personal data.")}
                ${t("Only new sessions after you opt in count. We send a summary at most once a day.")}
              </p>`
            : html`<p id="usage-disclosure">
                ${t("Share language and timing stats. No subtitles, translations or screenshots.")}
              </p>`
          : html`<p id="usage-disclosure">
              ${t("Sharing is unavailable in this build. No usage statistics are sent.")}
            </p>`
      }
      <div class="usage-actions">
        <div class="usage-options">
          <button type="button" class="link-button" @click=${this.showPreview}>
            ${this.surface === "settings" ? t("See exactly what is sent") : html`${t("Usage details")}${icon("chevron-right")}`}
          </button>
          ${this.surface === "settings" ? nothing : html`<span class="usage-reassurance">${t("Turn off anytime in Settings.")}</span>`}
        </div>
        ${!home && available && !enabled ? this.invitation() : nothing}
        ${
          home
            ? html`
                <button
                  type="button"
                  class="secondary-button"
                  ?disabled=${this.saving}
                  @click=${() => this.choose(false)}
                >
                  ${t("No thanks")}
                </button>
                <button
                  type="button"
                  class="secondary-button usage-agree"
                  ?disabled=${this.saving}
                  @click=${() => this.choose(true)}
                >
                  ${t("Agree")}
                </button>
              `
            : nothing
        }
      </div>
      ${this.failed ? html`<p role="alert">${t("Couldn’t save your choice. Try again.")}</p>` : nothing}
      ${this.dialog()}
    </div>`;
  }
}
