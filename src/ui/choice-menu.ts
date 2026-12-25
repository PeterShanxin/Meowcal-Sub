import { LitElement, html, nothing } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import { LocaleController } from "../i18n/lit-controller";
import { icon } from "./icons";
import { morphPanel, placePanel } from "./language-panel-motion";
import "../styles/language-picker.css";
import "../styles/choice-menu.css";

export interface MenuChoice {
  value: string;
  name: string;
  /** One line on what choosing this does, when the name alone does not say. */
  detail?: string;
}

let nextId = 0;

/**
 * A short list of choices that opens out of its button the way the Home
 * language menu does: same panel, same motion, same keys, without the search.
 */
@customElement("meowcal-choice-menu")
export class ChoiceMenu extends LitElement {
  @property() label = "";
  @property() describedBy = "";
  @property() value = "";
  @property({ attribute: false }) choices: readonly MenuChoice[] = [];
  @property({ type: Boolean }) disabled = false;
  @property({ attribute: false }) onPick!: (value: string) => void;

  @query("button") private button!: HTMLButtonElement;
  @query("[popover]") private panel!: HTMLElement;
  @query("[role=listbox]") private list!: HTMLElement;
  @state() private expanded = false;
  @state() private active = "";
  private readonly listId = `choice-list-${++nextId}`;
  private motion?: Animation;
  private listeners?: AbortController;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  disconnectedCallback() {
    this.listeners?.abort();
    this.motion?.cancel();
    if (this.panel?.matches(":popover-open")) this.panel.hidePopover();
    this.expanded = false;
    super.disconnectedCallback();
  }

  private readonly place = () => placePanel(this.panel, this.button);

  private async open() {
    if (this.expanded || this.disabled) return;
    this.motion?.cancel();
    this.active = this.value;
    this.expanded = true;
    await this.updateComplete;
    if (!this.expanded || !this.isConnected) return;
    this.panel.inert = false;
    delete this.panel.dataset.openedHeight;
    this.panel.showPopover();
    this.place();
    this.list.focus({ preventScroll: true });
    this.motion = morphPanel(this.panel, this.button, false);
    this.listeners = new AbortController();
    const { signal } = this.listeners;
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (this.contains(event.target as Node)) return;
        this.close(true);
        if (event.button === 0) event.preventDefault();
      },
      { capture: true, signal },
    );
    document.addEventListener(
      "focusin",
      (event) => {
        if (!this.contains(event.target as Node)) this.close(false);
      },
      { signal },
    );
    window.addEventListener("resize", this.place, { signal });
    document.addEventListener("scroll", this.place, { capture: true, signal });
  }

  private close(focus: boolean) {
    if (!this.expanded) return;
    this.listeners?.abort();
    this.expanded = false;
    this.motion?.cancel();
    this.panel.inert = true;
    if (focus) this.button.focus({ preventScroll: true });
    this.motion = morphPanel(this.panel, this.button, true);
    if (this.motion) this.motion.onfinish = () => this.panel.hidePopover();
    else this.panel.hidePopover();
  }

  private select(value: string) {
    this.close(true);
    if (value && value !== this.value) this.onPick(value);
  }

  private triggerKey(event: KeyboardEvent) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    void this.open();
  }

  private navigate(event: KeyboardEvent) {
    if (event.key === "Tab") return this.close(true);
    if (event.key === "Escape") {
      event.stopPropagation();
      this.close(true);
    } else if (event.key === "Enter" || event.key === " ") {
      this.select(this.active);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const index = this.choices.findIndex(({ value }) => value === this.active);
      const step = event.key === "ArrowDown" ? 1 : -1;
      const next = (index + step + this.choices.length) % this.choices.length;
      this.active = this.choices[next]?.value ?? "";
    } else return;
    event.preventDefault();
  }

  protected willUpdate() {
    if (this.disabled && this.expanded) this.close(false);
  }

  protected render() {
    const current = this.choices.find(({ value }) => value === this.value);
    return html`
      <button
        type="button"
        class="choice-trigger"
        aria-haspopup="listbox"
        aria-expanded=${String(this.expanded)}
        aria-controls=${this.listId}
        aria-label=${`${this.label}: ${current?.name ?? ""}`}
        aria-describedby=${this.describedBy || nothing}
        ?disabled=${this.disabled}
        @keydown=${this.triggerKey}
        @click=${() => (this.expanded ? this.close(true) : this.open())}
      >
        <span>${current?.name ?? ""}</span>${icon("chevron-down")}
      </button>
      <div
        class="language-panel choice-panel"
        popover="manual"
        aria-hidden=${String(!this.expanded)}
      >
        <div
          class="language-results"
          role="listbox"
          tabindex="-1"
          id=${this.listId}
          aria-label=${this.label}
          aria-activedescendant=${this.active ? `${this.listId}-${this.active}` : nothing}
          @keydown=${this.navigate}
        >
          ${this.choices.map(
            ({ value, name, detail }) =>
              html`<div
                role="option"
                id=${`${this.listId}-${value}`}
                aria-selected=${String(value === this.value)}
                ?data-active=${value === this.active}
                @pointerdown=${(event: PointerEvent) => {
                  if (event.pointerType === "mouse") event.preventDefault();
                }}
                @click=${() => this.select(value)}
              >
                <span class="choice-text"
                  ><span>${name}</span>${detail ? html`<small>${detail}</small>` : nothing}</span
                >${value === this.value ? icon("check") : nothing}
              </div>`,
          )}
        </div>
      </div>
    `;
  }
}
