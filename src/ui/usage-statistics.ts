import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { icon } from "./icons";
import { showModalFrom } from "./motion";
import "../styles/usage.css";

interface Status {
  available: boolean;
  enabled: boolean;
  ask: boolean;
  installation_consent: boolean;
}

function fields(deviceCounts: boolean) {
  return [
    [
      "schema, summary",
      t(
        "Format version and a random code for this summary. A retry reuses the code so each session counts once.",
      ),
    ],
    ...(deviceCounts
      ? [
          [
            "installation",
            t(
              "Random monthly installation code. Used only to count active installations and those affected by errors.",
            ),
          ],
        ]
      : []),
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
        ? { available: false, enabled: false, ask: false, installation_consent: false }
        : await window.TauriBridge.invoke<Status>("usage_status", {
            prompt: this.surface !== "settings",
          });
      if (this.surface !== "settings" && this.status.available && this.status.ask) {
        await this.updateComplete;
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        if (!this.isConnected || document.visibilityState !== "visible") return;
        const enabled = await window.TauriBridge.invoke<boolean>("usage_notice_shown");
        this.status = {
          ...this.status,
          enabled,
          installation_consent: enabled,
          ask: enabled && this.status.ask,
        };
      }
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
      this.status = {
        ...this.status,
        enabled,
        installation_consent: enabled,
        ask: this.surface === "setup",
      };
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
    const raw = dialog.querySelector<HTMLDetailsElement>(".usage-raw");
    if (raw) raw.open = false;
    const content = dialog.querySelector(".usage-details");
    if (content) content.scrollTop = 0;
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

  private dialog() {
    const deviceCounts = this.status?.installation_consent || !this.status?.enabled;
    return html`<dialog class="usage-dialog" aria-labelledby="usage-heading">
      <header>
        <h2 id="usage-heading">${t("Usage details")}</h2>
        <form method="dialog"><button class="quiet-button">${t("Close")}</button></form>
      </header>
      <div class="usage-details">
        <div class="usage-privacy-note">
          ${icon("shield")}
          <div>
            <strong>${t("Only usage statistics are shared")}</strong>
            <p>
              ${t("No subtitles, translations, screenshots, account details or hardware identifiers.")}
            </p>
          </div>
        </div>
        <section class="usage-category" aria-labelledby="usage-category-heading">
          <h3 id="usage-category-heading">${t("What we count")}</h3>
          <dl class="usage-category-list">
            <dt>${t("App usage")}</dt>
            <dd>
              ${t("Language pairs, app version, processor type and recognition and translation methods.")}
            </dd>
            <dt>${t("Performance and errors")}</dt>
            <dd>${t("Translation time ranges and counts of six types of errors.")}</dd>
            ${
              deviceCounts
                ? html`<dt>${t("Active installations")}</dt>
                    <dd>
                      ${t("A random code changes monthly. Each installation counts once per day and per month. After each day or month, only the counting records are removed; totals stay.")}
                    </dd>`
                : nothing
            }
          </dl>
        </section>
        <section class="usage-retention" aria-labelledby="usage-retention-heading">
          <h3 id="usage-retention-heading">${t("When statistics are sent")}</h3>
          <p>
            ${t("Only new sessions while sharing is enabled count. We send a summary at most once a day.")}
          </p>
          <p>
            ${t("Turn this off anytime in Settings → Privacy.")}
            ${
              deviceCounts
                ? t(
                    "Turning sharing off cancels pending sends. Local records stay available for feedback for 7 days. The service keeps aggregate totals long term.",
                  )
                : t(
                    "Turning sharing off cancels pending sends. Local records stay available for feedback for 7 days. The service keeps daily totals for 13 months.",
                  )
            }
          </p>
        </section>
        <details class="usage-raw disclosure">
          <summary>${icon("chevron-right")}${t("View raw summary and fields")}</summary>
          <div class="usage-raw-content">
            <strong
              >${this.status?.enabled && this.status.available ? t("Your next summary") : t("Local preview only")}</strong
            >
            ${
              this.preview
                ? html`<pre dir="ltr" tabindex="0">${this.preview}</pre>`
                : html`<p role="status">
                    ${this.previewFailed ? t("Couldn’t prepare a preview.") : this.preview === undefined ? t("Preparing preview…") : t("No new sessions to share.")}
                  </p>`
            }
            <dl class="usage-field-list">
              ${fields(deviceCounts).map(
                ([name, detail]) =>
                  html`<dt><code>${name}</code></dt>
                    <dd>${detail}</dd>`,
              )}
            </dl>
          </div>
        </details>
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
    const { available, enabled, ask, installation_consent } = this.status;
    if ((!ask || !available) && this.surface !== "settings") return nothing;
    if (this.failed && this.surface !== "settings") return nothing;
    if (this.surface === "home") {
      return html`<div class="usage-notice" role="status">
        <p>
          ${t("Usage statistics are on by default. No subtitles, translations, screenshots, account details or hardware identifiers. Turn off in Settings → Privacy.")}
        </p>
        <button
          class="link-button usage-dismiss"
          type="button"
          @click=${() => {
            this.status = { ...this.status!, ask: false };
          }}
        >
          ${t("Got it")}
        </button>
      </div>`;
    }
    if (this.surface === "setup") {
      return html`<div class="usage-setup-notice">
          <p>
            ${t("Usage statistics are on by default. No subtitles, translations, screenshots, account details or hardware identifiers. Turn off in Settings → Privacy.")}
          </p>
          <button class="link-button" type="button" @click=${this.showPreview}>
            ${t("Usage details")}${icon("chevron-right")}
          </button>
        </div>
        ${this.dialog()}`;
    }
    return html`<div class="usage-panel">
      <div class="usage-heading">
        <label for="usage-switch"><strong>${t("Help improve Meowcal Sub")}</strong></label>
        <input
          id="usage-switch"
          aria-describedby=${available ? "usage-disclosure usage-exclusions" : "usage-disclosure"}
          type="checkbox"
          role="switch"
          class="switch"
          .checked=${live(enabled)}
          ?disabled=${this.saving || !available}
          @change=${(event: Event) => this.choose((event.target as HTMLInputElement).checked)}
        />
      </div>
      <div class="usage-disclosure">
        <p id="usage-disclosure">
          ${
            available
              ? enabled && !installation_consent
                ? t("Share language and timing stats.")
                : t("Share language, performance and activity stats.")
              : t("Sharing is unavailable in this build. No usage statistics are sent.")
          }
        </p>
        <div class="usage-disclosure-footer">
          ${
            available
              ? html`<p id="usage-exclusions">${t("No text, images, account or hardware IDs.")}</p>`
              : nothing
          }
          <button type="button" class="link-button" @click=${this.showPreview}>
            ${t("Usage details")}${icon("chevron-right")}
          </button>
        </div>
      </div>
      ${this.failed ? html`<p role="alert">${t("Couldn’t save your choice. Try again.")}</p>` : nothing}
      ${this.dialog()}
    </div>`;
  }
}
