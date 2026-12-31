import { LitElement, html, nothing, type PropertyValues } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { icon } from "./icons";
import { languageLabel, sameLanguage } from "./languages";
import { morphPanel, placePanel } from "./language-panel-motion";
import { prefersReducedMotion } from "../scripts/island-motion";
import {
  recentLanguages,
  rememberLanguage,
  searchLanguages,
  type Choice,
  type LanguageSide,
} from "./language-search";
import "../styles/language-picker.css";

let nextId = 0;

@customElement("meowcal-language-picker")
export class LanguagePicker extends LitElement {
  @property() side: LanguageSide = "source";
  @property() label = "";
  @property() value = "";
  @property({ attribute: false }) choices: readonly Choice[] = [];
  @property() blocked = "";
  @property() describedBy = "";
  @property({ type: Boolean }) disabled = false;
  @property({ attribute: false }) onPick!: (value: string) => void;

  @query("button") private button!: HTMLButtonElement;
  @query("[popover]") private panel!: HTMLElement;
  @query("input") private input!: HTMLInputElement;
  @state() private expanded = false;
  @state() private text = "";
  @state() private active = "";
  private readonly listId = `language-list-${++nextId}`;
  private recent: string[] = [];
  private motion?: Animation;
  private widthMotion?: Animation;
  private previousWidth?: number;
  private listeners?: AbortController;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  disconnectedCallback() {
    this.dismiss();
    this.widthMotion?.cancel();
    super.disconnectedCallback();
  }

  private get results() {
    return searchLanguages(this.choices, this.text, this.recent);
  }

  private get navigation() {
    return this.results.filter(({ value }) => !sameLanguage(value, this.blocked));
  }

  private async open(text = "") {
    if (this.expanded || this.disabled) return;
    this.motion?.cancel();
    this.recent = recentLanguages(this.side);
    this.text = text;
    const options = this.navigation;
    this.active =
      options.find(({ value }) => sameLanguage(value, this.value))?.value ??
      options[0]?.value ??
      "";
    this.expanded = true;
    await this.updateComplete;
    if (!this.expanded || !this.isConnected) return;
    this.panel.inert = false;
    delete this.panel.dataset.openedHeight;
    this.panel.showPopover();
    this.place();
    this.input.focus({ preventScroll: true });
    this.reveal();
    this.motion = morphPanel(this.panel, this.button, false);
    this.listeners = new AbortController();
    const { signal } = this.listeners;
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (this.contains(event.target as Node)) return;
        // Keep focus on the opener while allowing the outside control's click.
        this.close(true);
        if (event.button === 0) event.preventDefault();
      },
      { capture: true, signal },
    );
    document.addEventListener(
      "focusin",
      (e) => {
        if (!this.contains(e.target as Node)) this.close(false);
      },
      { signal },
    );
    window.addEventListener("resize", this.place, { signal });
    document.addEventListener(
      "scroll",
      (e) => {
        if (!this.panel.contains(e.target as Node)) this.place();
      },
      { capture: true, signal },
    );
  }

  private readonly place = () => placePanel(this.panel, this.button);

  reposition() {
    if (this.expanded && this.panel?.matches(":popover-open")) this.place();
  }

  // Also called when the enclosing island folds or the session locks.
  dismiss() {
    this.listeners?.abort();
    this.motion?.cancel();
    if (this.panel?.matches(":popover-open")) this.panel.hidePopover();
    this.expanded = false;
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
    if (!value || sameLanguage(value, this.blocked)) return;
    rememberLanguage(this.side, value);
    this.close(true);
    this.onPick(value);
  }

  private reveal() {
    const option = this.querySelector<HTMLElement>("[data-active]");
    if (!option) return;
    const list = option.parentElement!;
    const top = option.offsetTop;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (top + option.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = top + option.offsetHeight - list.clientHeight;
  }

  private triggerKey(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return;
    const type = event.key.length === 1 && event.key !== " ";
    if (type || event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      void this.open(type ? event.key : "");
    }
  }

  private navigate(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === "Tab") {
      this.close(true);
      return;
    }
    if (event.key === "Escape") {
      event.stopPropagation();
      this.close(true);
    } else if (event.key === "Enter") {
      this.select(this.active);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const options = this.navigation;
      const index = options.findIndex(({ value }) => value === this.active);
      const next = (index + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
      this.active = options[next]?.value ?? "";
      void this.updateComplete.then(() => this.reveal());
    } else return;
    event.preventDefault();
  }

  private filter() {
    this.text = this.input.value;
    this.active = this.navigation[0]?.value ?? "";
    void this.updateComplete.then(() => {
      // A panel opened by typing may need to grow as the search is cleared; it never shrinks.
      if (this.expanded) this.place();
      this.reveal();
    });
  }

  protected willUpdate(changed: PropertyValues) {
    if (
      changed.has("value") &&
      changed.get("value") &&
      this.closest("#island-pair, .session-panel") &&
      this.offsetWidth &&
      !prefersReducedMotion()
    ) {
      this.previousWidth = this.getBoundingClientRect().width;
      this.widthMotion?.cancel();
      this.removeAttribute("data-language-width-morph");
    }
    if (this.disabled && this.expanded) this.dismiss();
    if (
      this.expanded &&
      (changed.has("choices") || changed.has("blocked")) &&
      !this.navigation.some(({ value }) => value === this.active)
    )
      this.active = this.navigation[0]?.value ?? "";
  }

  protected updated() {
    const before = this.previousWidth;
    this.previousWidth = undefined;
    const after = this.getBoundingClientRect().width;
    if (!before || !after || Math.abs(after - before) < 1) return;
    this.setAttribute("data-language-width-morph", "");
    const animation = this.animate([{ width: `${before}px` }, { width: `${after}px` }], {
      duration: 210,
      easing: "cubic-bezier(.2,.7,.25,1)",
    });
    this.widthMotion = animation;
    const settle = () => {
      if (this.widthMotion === animation) this.removeAttribute("data-language-width-morph");
    };
    animation.onfinish = animation.oncancel = settle;
  }

  protected render() {
    const search =
      this.side === "source" ? t("Search source languages") : t("Search target languages");
    const entries = this.expanded || this.panel?.matches(":popover-open") ? this.results : [];
    return html`
      <button
        type="button"
        class=${`language-trigger language-${this.side}${this.value ? "" : " language-unset"}`}
        data-island-tooltip=${this.closest("#island-pair") ? search : nothing}
        aria-haspopup="listbox"
        aria-expanded=${String(this.expanded)}
        aria-controls=${this.listId}
        aria-describedby=${this.describedBy || nothing}
        ?disabled=${this.disabled}
        @keydown=${this.triggerKey}
        @click=${() => (this.expanded ? this.close(true) : this.open())}
      >
        <span class="language-caption">${this.label}</span>
        <span class="language-name"
          >${this.value ? languageLabel(this.value) : t("Choose a language")}</span
        >
        ${icon("chevron-down")}
      </button>
      <div class="language-panel" popover="manual" aria-hidden=${String(!this.expanded)}>
        <input
          type="text"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded=${String(this.expanded)}
          aria-label=${search}
          aria-controls=${this.listId}
          aria-activedescendant=${this.active ? `${this.listId}-${this.active}` : nothing}
          placeholder=${t("Search languages")}
          autocomplete="off"
          spellcheck="false"
          .value=${this.text}
          @input=${this.filter}
          @keydown=${this.navigate}
        />
        <div class="language-results" role="listbox" id=${this.listId} aria-label=${this.label}>
          ${entries.map(
            ({ value, name }) =>
              html` <div
                role="option"
                id=${`${this.listId}-${value}`}
                aria-selected=${String(sameLanguage(value, this.value))}
                aria-disabled=${String(sameLanguage(value, this.blocked))}
                ?data-active=${value === this.active}
                @pointerdown=${(e: PointerEvent) => {
                  if (e.pointerType === "mouse") e.preventDefault();
                }}
                @click=${() => this.select(value)}
              >
                <span>${name}</span>${sameLanguage(value, this.value) ? icon("check") : nothing}
              </div>`,
          )}
        </div>
        ${entries.length ? nothing : html`<span role="status" class="language-empty">${t("No matching languages")}</span>`}
      </div>
    `;
  }
}
