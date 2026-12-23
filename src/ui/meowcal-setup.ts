import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { LitElement, html } from "lit";
import { customElement, state } from "lit/decorators.js";
import type { AppSettings, EngineStatus } from "./contracts";
import {
  applyLanguageSelection,
  catalogError,
  ensureDistinctLanguagePair,
  loadLanguageCatalog,
  reloadLanguageCatalog,
  samePair,
} from "./languages";
import { recentLanguages, type LanguageSide } from "./language-search";
import { forSettings } from "./recognition";
import type { PackEvent } from "./recognition-packs";
import { pickSampleTranslation } from "./sample-translations";
import { loadFailure, needsEngineInstall, needsReinstall, setupFailureCode } from "./setup-failure";
import {
  applyLine,
  applyPackLine,
  failRows,
  preferDisplayLanguage,
  SETUP_DONE_KEY,
  engineItems,
  readerItems,
  included,
  stepsFor,
  type CoreDownloads,
  type ItemId,
  type ItemProgress,
  type SetupItem,
  type SetupStep,
} from "./setup-plan";
import { renderFooter, renderStep, type CopyState, type SampleResult } from "./setup-steps";
import "./meowcal-titlebar";

@customElement("meowcal-setup")
export class MeowcalSetup extends LitElement {
  constructor() {
    super();
    new LocaleController(this);
  }
  @state() private step: SetupStep = "welcome";
  @state() private settings: AppSettings | null = null;
  @state() private loading = true;
  @state() private working = false;
  @state() private error: string | null = null;
  @state() private supportCode = "";
  /** The code of the engine check that runs after the install, or "". */
  @state() private stage = "";
  @state() private sample: SampleResult | null = null;
  @state() private sampleSource = "";
  @state() private copyState: CopyState = "idle";
  @state() private modelTermsAccepted = false;
  @state() private existingEngine = false;
  @state() private downloads: CoreDownloads | null = null;
  @state() private installedReaders: ReadonlySet<string> = new Set();
  @state() private choices: ReadonlyMap<string, boolean> = new Map();
  @state() private readersOpen = false;
  @state() private rows: Record<string, ItemProgress> = {};
  /** The plan the install step runs, fixed when it starts. */
  @state() private items: SetupItem[] = [];
  private engineInstalled = false;
  private details: string[] = [];
  private unlisten: Array<() => void> = [];

  protected createRenderRoot(): HTMLElement | DocumentFragment {
    return this;
  }

  connectedCallback(): void {
    super.connectedCallback();
    void this.initialize();
  }

  disconnectedCallback(): void {
    this.unlisten.splice(0).forEach((callback) => callback());
    super.disconnectedCallback();
  }

  protected updated(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("step")) this.querySelector<HTMLElement>("h1")?.focus();
    if (changed.has("error"))
      this.querySelector(".error-box")?.scrollIntoView({ block: "nearest" });
  }

  private async initialize(): Promise<void> {
    this.loading = true;
    try {
      await this.listenForSetup();
      if (!window.TauriBridge.isBrowserMode()) {
        this.reset(await window.TauriBridge.invoke<boolean>("wizard_existing_engine"));
      }
      await Promise.all([this.loadSettings(), this.loadDownloads(), this.loadReaders()]);
    } catch (error) {
      this.unlisten.splice(0).forEach((unlisten) => unlisten());
      this.error = this.message(error);
      this.loading = false;
    }
  }

  private async loadSettings(): Promise<void> {
    if (!this.loading && this.settings) return;
    this.loading = true;
    this.error = null;
    this.supportCode = "";
    try {
      const [settings] = await Promise.all([
        window.TauriBridge.invoke<AppSettings>("get_settings"),
        loadLanguageCatalog(),
      ]);
      if (needsReinstall(this.message(catalogError))) throw catalogError;
      const pair = ensureDistinctLanguagePair(settings);
      // Someone who finished Setup before already chose a pair; keep it on a repair run.
      const firstRun = !this.existingEngine && localStorage.getItem(SETUP_DONE_KEY) !== "true";
      this.settings = firstRun
        ? preferDisplayLanguage(pair, navigator.languages, recentLanguages("source")[0])
        : pair;
    } catch (error) {
      console.warn("[Meowcal] setup settings unavailable", error);
      ({ error: this.error, supportCode: this.supportCode } = loadFailure(this.message(error)));
    } finally {
      this.loading = false;
    }
  }

  private async loadDownloads(): Promise<void> {
    if (window.TauriBridge.isBrowserMode()) return;
    this.downloads = await window.TauriBridge.invoke<CoreDownloads | null>(
      "wizard_downloads",
    ).catch(() => null);
  }

  private async loadReaders(): Promise<void> {
    const installed = await window.TauriBridge.invoke<string[]>("get_ocr_languages").catch(
      () => [] as string[],
    );
    this.installedReaders = new Set(installed ?? []);
  }

  private async listenForSetup(): Promise<void> {
    this.unlisten.push(
      await window.TauriBridge.event.listen("wizard-reset", (event) =>
        this.reset(event.payload === true),
      ),
    );
    this.unlisten.push(
      await window.TauriBridge.event.listen("wizard-output", (event) => {
        const payload = event.payload as { line?: string; stream?: string };
        if (!payload.line) return;
        this.details.push(payload.line);
        if (this.details.length > 200) this.details.shift();
        const order = this.items.map((item) => item.id);
        const rows = applyLine(this.rows, order, payload.line);
        if (rows) this.rows = rows;
      }),
    );
    this.unlisten.push(
      await window.TauriBridge.event.listen("recognition-pack", (event) => {
        const payload = event.payload as PackEvent;
        if (payload.state !== "progress") return;
        const id = `reader:${payload.id}`;
        const reader = this.rows[id];
        const row = reader && applyPackLine(reader, payload.line);
        if (row) this.rows = { ...this.rows, [id]: row };
      }),
    );
  }

  private message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private plan(): SetupItem[] {
    const items = engineItems(this.downloads);
    if (!this.settings || this.step !== "downloads") return items;
    const { ready, offer } = forSettings(this.settings, this.installedReaders);
    return [...items, ...readerItems(ready ? undefined : offer?.id, this.choices)];
  }

  private pickLanguage(side: LanguageSide, value: string): void {
    if (this.settings) this.settings = applyLanguageSelection(this.settings, side, value);
  }

  private swapLanguages(): void {
    if (this.settings) this.settings = applyLanguageSelection(this.settings, "swap");
  }

  /**
   * Saves only the chosen pair onto the latest stored settings, so an edit made
   * elsewhere while Setup was open is kept. Home picks the pair up when shown.
   */
  private async saveLanguages(): Promise<void> {
    if (!this.settings) return;
    const stored = await window.TauriBridge.invoke<AppSettings>("get_settings");
    if (samePair(stored, this.settings)) return;
    await window.TauriBridge.invoke("save_settings", {
      settings: {
        ...stored,
        sourceLanguage: this.settings.sourceLanguage,
        targetLanguage: this.settings.targetLanguage,
      },
      preserveLanguages: false,
    });
  }

  private async beginInstall(): Promise<void> {
    if (this.working || !this.modelTermsAccepted || !this.settings) return;
    this.items = this.plan().filter(included);
    this.rows = Object.fromEntries(
      this.items.map((item) => [item.id, { state: "waiting" } as ItemProgress]),
    );
    this.engineInstalled = false;
    this.step = "install";
    await this.runInstall();
  }

  /** Installs what is not done yet. Core keeps every verified file, so a retry resumes. */
  private async runInstall(): Promise<void> {
    if (this.working || !this.settings) return;
    this.working = true;
    this.error = null;
    this.supportCode = "";
    this.stage = "";
    this.copyState = "idle";
    try {
      await this.saveLanguages();
      const pending = this.items.find(
        ({ id, reader }) => !reader && !["done", "skipped"].includes(this.rows[id].state),
      );
      if (pending) this.markActive(pending.id);
      if (!this.engineInstalled) {
        await window.TauriBridge.invoke("wizard_install_engine");
        this.engineInstalled = true;
        this.finishRequired();
      }
      for (const { id, reader } of this.items) {
        if (!reader || this.rows[id].state === "done" || this.rows[id].state === "skipped")
          continue;
        this.markActive(id);
        await window.TauriBridge.invoke("install_recognition_pack", { id: reader.id });
        this.rows = { ...this.rows, [id]: { state: "done" } };
        await reloadLanguageCatalog();
      }
      await this.verifyReady();
    } catch (error) {
      this.fail(this.message(error));
    }
  }

  private markActive(id: ItemId): void {
    if (this.rows[id]?.state !== "active") this.rows = { ...this.rows, [id]: { state: "active" } };
  }

  private finishRequired(): void {
    const rows = { ...this.rows };
    for (const item of this.items) {
      if (!item.reader && rows[item.id]?.state !== "skipped") rows[item.id] = { state: "done" };
    }
    this.rows = rows;
  }

  private skipReader(id: ItemId): void {
    if (this.working || this.rows[id]?.state !== "failed") return;
    this.rows = { ...this.rows, [id]: { state: "skipped" } };
    void this.runInstall();
  }

  private async verifyReady(): Promise<void> {
    this.stage = "ENGINE_NOT_READY";
    await window.TauriBridge.invoke("wizard_start_service");
    const engine = await window.TauriBridge.invoke<EngineStatus>("refresh_engine_status");
    if (engine.phase !== "ready" || !engine.serviceRunning) throw new Error("ENGINE_NOT_READY");
    this.stage = "";
    if (!this.settings) throw new Error("SETTINGS_UNAVAILABLE");
    await loadLanguageCatalog();
    const { sourceLanguage, targetLanguage } = ensureDistinctLanguagePair(this.settings);
    const input = pickSampleTranslation(sourceLanguage, targetLanguage);
    this.stage = "ENGINE_SAMPLE_TRANSLATION_FAILED";
    const sample = await window.TauriBridge.invoke<SampleResult>("wizard_test_translation", {
      ...input,
      targetLanguage,
    });
    if (!sample.translatedText) throw new Error("ENGINE_SAMPLE_TRANSLATION_FAILED");
    this.sample = sample;
    this.sampleSource = input.sourceText;
    this.working = false;
    this.step = "ready";
  }

  private fail(error: string): void {
    this.working = false;
    this.supportCode = setupFailureCode(error, this.stage);
    if (needsEngineInstall(this.supportCode)) this.engineInstalled = false;
    this.rows = failRows(this.rows, this.stage !== "");
    this.error = error || this.supportCode;
    this.details.push(error);
  }

  private reset(existing = false): void {
    this.modelTermsAccepted = false;
    this.existingEngine = existing;
    this.step = stepsFor(existing)[0];
    this.working = false;
    this.error = null;
    this.supportCode = "";
    this.stage = "";
    this.sample = null;
    this.sampleSource = "";
    this.copyState = "idle";
    this.details = [];
    this.choices = new Map();
    this.readersOpen = false;
    this.rows = {};
    this.items = [];
  }

  private async copyDetails(): Promise<void> {
    const report = [this.supportCode, ...this.details].filter(Boolean).join("\n");
    try {
      await navigator.clipboard.writeText(report);
      this.copyState = "copied";
    } catch (error) {
      console.warn("[Meowcal] setup details could not be copied", error);
      this.copyState = "failed";
    }
  }

  private async close(): Promise<void> {
    try {
      await window.TauriBridge.invoke("close_engine_wizard", {
        modelDownloaded: Boolean(this.sample) || this.existingEngine,
        selectedModel: null,
      });
    } catch (error) {
      this.error = this.message(error);
    }
  }

  private go(offset: number): void {
    const steps = stepsFor(this.existingEngine);
    const next = steps[steps.indexOf(this.step) + offset];
    if (next) this.step = next;
  }

  private selectReaders(ids: string[], selected: boolean): void {
    const choices = new Map(this.choices);
    for (const id of ids) choices.set(id, selected);
    this.choices = choices;
  }

  protected render() {
    const view = {
      step: this.step,
      steps: stepsFor(this.existingEngine),
      settings: this.settings,
      loading: this.loading,
      working: this.working,
      error: this.error,
      supportCode: this.supportCode,
      stage: this.stage,
      sample: this.sample,
      sampleSource: this.sampleSource,
      copyState: this.copyState,
      modelTermsAccepted: this.modelTermsAccepted,
      existingEngine: this.existingEngine,
      items: this.step === "install" ? this.items : this.plan(),
      readersOpen: this.readersOpen,
      rows: this.rows,
    };
    const actions = {
      retryLoad: () => void (this.unlisten.length ? this.loadSettings() : this.initialize()),
      install: () => void this.beginInstall(),
      retry: () => void this.runInstall(),
      skipReader: (id: ItemId) => this.skipReader(id),
      copyDetails: () => void this.copyDetails(),
      next: () => this.go(1),
      back: () => this.go(-1),
      close: () => void this.close(),
      acceptModelTerms: (accepted: boolean) => (this.modelTermsAccepted = accepted),
      pickLanguage: (side: LanguageSide, value: string) => this.pickLanguage(side, value),
      swapLanguages: () => this.swapLanguages(),
      toggleReaders: () => (this.readersOpen = !this.readersOpen),
      selectReaders: (ids: string[], selected: boolean) => this.selectReaders(ids, selected),
    };
    return html`
      <div class="wizard-frame">
        <meowcal-titlebar label=${t("Meowcal Sub Setup")} no-maximize></meowcal-titlebar>
        ${renderStep(view, actions)} ${renderFooter(view, actions)}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "meowcal-setup": MeowcalSetup;
  }
}
