import { LitElement, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { LocaleController } from "../i18n/lit-controller";
import { getLocale, t } from "../i18n";
import type { UiSnapshot } from "./contracts";
import { recoveringEngine, operationReason } from "./home-state";
import { visibleSupportCode } from "./error-copy";
import {
  applyPackEvent,
  CANCELLED,
  failureText,
  megabytes,
  packRows,
  stallText,
  transferText,
  type Activity,
  type PackEvent,
  type PackInfo,
  type PackList,
  type PackRow,
} from "./recognition-packs";

function renderSupportCode(error: string) {
  const code = visibleSupportCode(error);
  return code ? html`<code class="support-code support-code-badge">${code}</code>` : nothing;
}

@customElement("meowcal-recognition-packs")
export class RecognitionPacks extends LitElement {
  @property({ attribute: false }) snapshot!: UiSnapshot;
  @state() private packs?: PackInfo[];
  @state() private activity = new Map<string, Activity>();
  @state() private failed = false;
  private unlisten?: () => void;
  private generation = 0;
  private revision = 0;

  constructor() {
    super();
    new LocaleController(this);
  }
  protected createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    void this.subscribe(++this.generation);
  }

  disconnectedCallback() {
    ++this.generation;
    ++this.revision;
    this.unlisten?.();
    super.disconnectedCallback();
  }

  private async subscribe(generation: number) {
    try {
      const stop = await window.TauriBridge.event.listen("recognition-pack", ({ payload }) => {
        if (generation !== this.generation) return;
        const event = payload as PackEvent;
        this.activity = applyPackEvent(this.activity, event);
        if (event.state === "finished") this.changed();
      });
      if (generation !== this.generation) return stop();
      this.unlisten = stop;
      await this.refresh();
    } catch {
      this.failed = true;
    }
  }

  protected updated(changes: Map<PropertyKey, unknown>) {
    const before = changes.get("snapshot") as UiSnapshot | undefined;
    if (
      before &&
      (before.damagedPacks !== this.snapshot.damagedPacks ||
        before.ocrLanguages !== this.snapshot.ocrLanguages)
    )
      void this.refresh();
  }

  private async refresh() {
    const revision = ++this.revision;
    try {
      const list = await window.TauriBridge.invoke<PackList>("get_recognition_packs");
      if (revision !== this.revision) return;
      this.failed = false;
      this.packs = list.packs;
      if (
        list.installing &&
        !this.activity.has(list.installing) &&
        !list.packs.some((pack) => pack.id === list.installing && pack.installed)
      )
        this.activity = applyPackEvent(this.activity, { id: list.installing, state: "started" });
    } catch {
      if (revision === this.revision) this.failed = true;
    }
  }

  private changed() {
    this.dispatchEvent(new Event("readers-changed", { bubbles: true }));
    void this.refresh();
  }

  private async run(id: string, action: "install" | "remove") {
    const revision = this.revision;
    const next = new Map(this.activity);
    next.set(
      id,
      action === "remove" ? { kind: "removing" } : { kind: "downloading", transfer: {} },
    );
    this.activity = next;
    try {
      await window.TauriBridge.invoke(
        action === "install" ? "install_recognition_pack" : "remove_recognition_pack",
        { id },
      );
      this.activity = applyPackEvent(this.activity, { id, state: "finished" });
      if (action === "remove" || revision === this.revision) this.changed();
    } catch (error) {
      const updated = new Map(this.activity);
      if (String(error) === CANCELLED) updated.delete(id);
      else updated.set(id, { kind: "failed", error: String(error), retry: action });
      this.activity = updated;
    }
  }

  private async cancel() {
    try {
      await window.TauriBridge.invoke("cancel_recognition_pack");
    } catch {
      this.failed = true;
    }
  }

  private row(row: PackRow, disabled: boolean) {
    const { activity, id } = row;
    const action =
      activity?.kind === "failed"
        ? activity.retry
        : row.status === "installed" || row.status === "removing"
          ? "remove"
          : "install";
    const label =
      row.status === "failed"
        ? t("Try again")
        : row.status === "needsRepair"
          ? t("Repair")
          : action === "remove"
            ? t("Remove")
            : t("Install");
    const status =
      row.status === "installed"
        ? t("Installed")
        : row.status === "needsRepair"
          ? t("Needs repair")
          : row.status === "available"
            ? t("Available")
            : row.status === "removing"
              ? t("Removing…")
              : "";
    const name = row.languages.join(", ") || id;
    return html`<div class="list-row">
      <span
        ><strong>${name}</strong>
        <small
          >${[status, megabytes(row.size) + " MB", row.license].filter(Boolean).join(" · ")}</small
        >
        ${
          activity?.kind === "downloading"
            ? html`<progress
                  aria-label=${name}
                  max="100"
                  value=${activity.transfer.percent ?? nothing}
                ></progress>
                <small role="status"
                  >${transferText(row.size, activity.transfer)}
                  ${stallText(activity.transfer)}</small
                >`
            : nothing
        }
      </span>
      ${
        activity?.kind === "downloading"
          ? html`<button type="button" class="secondary-button" @click=${this.cancel}>
              ${t("Cancel")}
            </button>`
          : html`<button
              type="button"
              class="secondary-button"
              aria-describedby=${disabled ? "pack-reason" : nothing}
              ?disabled=${disabled}
              @click=${() => this.run(id, action)}
            >
              ${label}
            </button>`
      }
      ${
        activity?.kind === "failed"
          ? html`<div class="pack-failure">
              <small class="support-message" role="alert">
                <span class="support-message-text">${failureText(activity.error)}</span>
                ${renderSupportCode(activity.error)}
              </small>
              <details>
                <summary>${t("Technical details")}</summary>
                ${activity.error}
              </details>
            </div>`
          : nothing
      }
    </div>`;
  }

  protected render() {
    const active = [...this.activity.values()].find((a) => a.kind !== "failed");
    const disabled =
      recoveringEngine(this.snapshot) ||
      Boolean(active) ||
      this.snapshot.running ||
      this.snapshot.busy !== "idle";
    const reason =
      active?.kind === "downloading"
        ? t("Wait for the reader download to finish.")
        : active?.kind === "removing"
          ? t("Wait for reader removal to finish.")
          : this.snapshot.running
            ? t("Stop translation to change readers.")
            : operationReason(this.snapshot);
    const rows = packRows(
      this.packs ?? [],
      this.activity,
      this.snapshot.damagedPacks ?? new Set(),
      this.snapshot.settings,
      getLocale(),
    );
    return html`<div class="list-row">
        <span
          ><strong>${t("Recognition languages")}</strong>
          <small id="pack-reason"
            >${reason || t("Built in · Chinese, Japanese and Latin scripts")}</small
          ></span
        >
      </div>
      ${
        this.failed
          ? html`<div class="list-row">
              <span role="alert">${t("Could not refresh the recognition languages.")}</span>
              <button type="button" class="secondary-button" @click=${() => this.refresh()}>
                ${t("Try again")}
              </button>
            </div>`
          : nothing
      }
      ${rows.map((row) => this.row(row, disabled))}`;
  }
}
