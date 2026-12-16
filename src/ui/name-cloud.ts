import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import type { NameCloudConfig } from "./contracts";
import { switchRow } from "./switch-row";
import "../styles/name-cloud.css";

interface Preset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
}

export type CheckResult = "ok" | "noKey" | "badAddress" | "refused" | "limited" | "failed";

export function checkMessage(result: CheckResult | "error"): string {
  switch (result) {
    case "ok":
      return t("Connected. Names will be checked in the cloud.");
    case "noKey":
      return t("Save an API key first.");
    case "badAddress":
      return t("Use an https address, or http only for this PC.");
    case "refused":
      return t("The provider refused the key or the model.");
    case "limited":
      return t("The provider is limiting requests. Try again later.");
    default:
      return t("Couldn’t reach the provider.");
  }
}

/** Optional cloud name detection with the user's own key. The key goes
 * straight to the native secure store and never into settings. */
@customElement("meowcal-name-cloud")
export class NameCloud extends LitElement {
  @property({ attribute: false }) config!: NameCloudConfig;
  @state() private presets: Preset[] = [];
  @state() private keySaved?: boolean;
  @state() private keyFailed = false;
  @state() private working = false;
  @state() private result?: CheckResult | "error" | "checking";
  private keyFor = "";

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  protected firstUpdated() {
    void this.loadPresets();
  }

  protected updated() {
    if (this.config.enabled && this.keyFor !== this.config.provider) void this.loadKey();
  }

  private native() {
    return !window.TauriBridge.isBrowserMode();
  }

  private async loadPresets() {
    if (!this.native()) return;
    try {
      this.presets = await window.TauriBridge.invoke<Preset[]>("name_cloud_presets");
    } catch {
      this.presets = [];
    }
  }

  private async loadKey() {
    const provider = (this.keyFor = this.config.provider);
    this.keySaved = undefined;
    if (!this.native()) return;
    try {
      const saved = await window.TauriBridge.invoke<boolean>("name_cloud_key_status", { provider });
      if (provider === this.config.provider) this.keySaved = saved;
    } catch {
      if (provider === this.keyFor) this.keySaved = false;
    }
  }

  private change(patch: Partial<NameCloudConfig>) {
    this.result = undefined;
    const detail = { ...this.config, ...patch };
    this.dispatchEvent(new CustomEvent("name-cloud-change", { detail, bubbles: true }));
  }

  private async saveKey(event: Event) {
    event.preventDefault();
    const input = (event.currentTarget as HTMLFormElement).elements.namedItem(
      "key",
    ) as HTMLInputElement;
    const key = input.value.trim();
    if (!key || this.working) return;
    await this.keyAction("name_cloud_key_save", { provider: this.config.provider, key }, true);
    if (this.keySaved) input.value = "";
  }

  private async keyAction(command: string, args: Record<string, string>, saved: boolean) {
    // The provider can change while this runs; the answer belongs to the old one.
    const provider = this.config.provider;
    this.working = true;
    this.keyFailed = false;
    this.result = undefined;
    try {
      await window.TauriBridge.invoke(command, args);
      if (provider === this.config.provider) this.keySaved = saved;
    } catch {
      if (provider === this.config.provider) this.keyFailed = true;
    } finally {
      this.working = false;
    }
  }

  private async check() {
    if (this.working) return;
    this.working = true;
    this.result = "checking";
    try {
      this.result = await window.TauriBridge.invoke<CheckResult>("name_cloud_check", {
        config: this.config,
      });
    } catch {
      this.result = "error";
    } finally {
      this.working = false;
    }
  }

  private keyRow() {
    const label = t("API key");
    if (this.keySaved) {
      return html`<div class="list-row">
        <span><strong>${label}</strong><small>${t("Saved on this PC")}</small></span>
        <button
          type="button"
          class="secondary-button"
          ?disabled=${this.working}
          @click=${() =>
            this.keyAction("name_cloud_key_clear", { provider: this.config.provider }, false)}
        >
          ${t("Remove")}
        </button>
      </div>`;
    }
    return html`<form class="list-row name-cloud-key" @submit=${this.saveKey}>
      <label for="name-cloud-key"><strong>${label}</strong></label>
      <span class="row-end">
        <input
          id="name-cloud-key"
          name="key"
          class="text-input"
          type="password"
          autocomplete="off"
          spellcheck="false"
          aria-describedby=${this.keyFailed ? "name-cloud-key-error" : nothing}
          ?disabled=${this.working || this.keySaved === undefined}
        />
        <button type="submit" class="secondary-button" ?disabled=${this.working}>
          ${t("Save")}
        </button>
      </span>
      ${
        this.keyFailed
          ? html`<small id="name-cloud-key-error" role="alert"
              >${t("Couldn’t save the key on this PC.")}</small
            >`
          : nothing
      }
    </form>`;
  }

  private fields() {
    const preset = this.presets.find((item) => item.id === this.config.provider);
    const custom = this.config.provider === "custom";
    return html`
      <label class="list-row">
        <strong>${t("Provider")}</strong>
        <select
          class="select compact"
          .value=${live(this.config.provider)}
          @change=${(event: Event) =>
            this.change({
              provider: (event.target as HTMLSelectElement).value,
              baseUrl: "",
              model: "",
            })}
        >
          ${this.presets.map(
            (item) =>
              html`<option value=${item.id} ?selected=${item.id === this.config.provider}>
                ${item.id === "custom" ? t("Other (OpenAI-compatible)") : item.label}
              </option>`,
          )}
        </select>
      </label>
      ${
        custom
          ? html`<label class="list-row">
              <strong>${t("Address")}</strong>
              <input
                class="text-input"
                type="url"
                spellcheck="false"
                .value=${live(this.config.baseUrl)}
                @change=${(event: Event) =>
                  this.change({ baseUrl: (event.target as HTMLInputElement).value.trim() })}
              />
            </label>`
          : nothing
      }
      <label class="list-row">
        <strong>${t("Model")}</strong>
        <input
          class="text-input"
          list="name-cloud-models"
          spellcheck="false"
          placeholder=${preset?.defaultModel ?? ""}
          .value=${live(this.config.model)}
          @change=${(event: Event) =>
            this.change({ model: (event.target as HTMLInputElement).value.trim() })}
        />
        <datalist id="name-cloud-models">
          ${(preset?.models ?? []).map((model) => html`<option value=${model}></option>`)}
        </datalist>
      </label>
      ${this.keyRow()}
      <div class="list-row">
        <span role="status"
          >${this.result === "checking" ? t("Checking…") : this.result ? checkMessage(this.result) : nothing}</span
        >
        <button
          type="button"
          class="secondary-button"
          ?disabled=${this.working || !this.keySaved}
          @click=${this.check}
        >
          ${t("Check")}
        </button>
      </div>
    `;
  }

  protected render() {
    if (!this.native()) return nothing;
    return html`
      ${switchRow(
        t("Check names in the cloud"),
        t("Finds more names with your own API key. While on, subtitle text goes to that provider."),
        this.config.enabled,
        (enabled) => this.change({ enabled }),
      )}
      ${this.config.enabled ? this.fields() : nothing}
    `;
  }
}
