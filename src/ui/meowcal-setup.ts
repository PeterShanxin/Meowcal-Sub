import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { LitElement, html } from "lit";
import { customElement, state } from "lit/decorators.js";
import type { AppSettings, EngineStatus } from "./contracts";
import { errorMessage } from "./error-copy";
import { setupMessage } from "./store-repair";
import {
  applyLanguageSelection,
  ensureDistinctLanguagePair,
  loadLanguageCatalog,
  reloadLanguageCatalog,
  type LanguageChange,
} from "./languages";
import type { LanguageSide } from "./language-search";
import { forSettings } from "./recognition";
import { pickSampleTranslation } from "./sample-translations";
import { loadFailure, needsEngineInstall, needsProgram, setupFailureCode } from "./setup-failure";
import {
  applyLine,
  applyPackLine,
  failRows,
  engineItems,
  readerItems,
  installItems,
  finishRequired,
  stepsFor,
  type CoreDownloads,
  type ItemId,
  type ItemProgress,
  type SetupItem,
  type SetupStep,
} from "./setup-plan";
import {
  closeSetup,
  hasEngine,
  listenForSetup,
  loadDownloads,
  loadReaders,
  loadSettings,
  restoreCore,
  savePair,
} from "./setup-native";
import { coreStep, type CoreStep } from "./setup-lines";
import { advance, notStarted, type Overall } from "./setup-overall";
import {
  missingAnswer,
  renderFooter,
  renderStep,
  type CopyState,
  type SampleResult,
  type SetupView,
} from "./setup-steps";
import { UsageConsent } from "./usage-consent";
import "./meowcal-titlebar";

@customElement("meowcal-setup")
export class MeowcalSetup extends LitElement implements SetupView {
  constructor() {
    super();
    new LocaleController(this);
  }
  @state() step: SetupStep = "welcome";
  @state() settings: AppSettings | null = null;
  @state() loading = true;
  @state() loadingLabel = "";
  @state() coreMissing = false;
  @state() working = false;
  @state() error: string | null = null;
  @state() supportCode = "";
  /** The code of the engine check that runs after the install, or "". */
  @state() stage = "";
  @state() sample: SampleResult | null = null;
  @state() sampleSource = "";
  @state() copyState: CopyState = "idle";
  @state() modelTermsAccepted = false;
  @state() existingEngine = false;
  @state() private downloads: CoreDownloads | null = null;
  @state() private installedReaders: ReadonlySet<string> = new Set();
  @state() private choices: ReadonlyMap<string, boolean> = new Map();
  @state() readersOpen = false;
  @state() rows: Record<string, ItemProgress> = {};
  @state() overall: Overall = notStarted;
  /** The user pressed the main button before the step was answered. */
  @state() asked = false;
  readonly usage = new UsageConsent(this, () => this.close());
  /** The plan the install step runs, fixed when it starts. */
  @state() private items: SetupItem[] = [];
  private engineInstalled = false;
  private settingsRead = 0;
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

  protected willUpdate(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("step")) this.asked = false;
  }

  protected updated(changed: Map<PropertyKey, unknown>): void {
    if (changed.has("step")) this.querySelector<HTMLElement>("h1")?.focus();
    if (changed.has("error"))
      this.querySelector(".error-box")?.scrollIntoView({ block: "nearest" });
  }

  private async initialize(): Promise<void> {
    const read = this.settingsRead;
    try {
      await listenForSetup(this.unlisten, {
        reset: (existing) => this.reset(existing),
        line: (line) => this.applyCoreLine(line),
        packLine: (id, line) => this.applyReaderLine(`reader:${id}`, line),
      });
      const opened = hasEngine().then<unknown>((e) => read === this.settingsRead && this.reset(e));
      [, this.installedReaders] = await Promise.all([opened, loadReaders()]);
    } catch (error) {
      this.unlisten.splice(0).forEach((unlisten) => unlisten());
      this.error = errorMessage(error);
      this.loading = false;
    }
  }

  private async loadSettings(): Promise<void> {
    const read = ++this.settingsRead;
    this.settings = null;
    this.loading = true;
    this.error = null;
    this.supportCode = "";
    try {
      if (this.coreMissing) await this.repairCore();
      const settings = await loadSettings(this.existingEngine);
      if (read === this.settingsRead) this.settings = settings;
    } catch (error) {
      if (read !== this.settingsRead) return;
      console.warn("[Meowcal] setup settings unavailable", error);
      const message = await setupMessage(error);
      if (read !== this.settingsRead) return;
      this.coreMissing ||= needsProgram(message);
      Object.assign(this, loadFailure(message, this.coreMissing));
    } finally {
      if (read === this.settingsRead) this.loading = false;
    }
  }

  /** What failed to load without Core is read again once it is back. */
  private async repairCore(): Promise<void> {
    await restoreCore((label) => (this.loadingLabel = label)).finally(() => {
      this.loadingLabel = "";
    });
    this.coreMissing = false;
    this.installedReaders = await loadReaders();
  }

  private applyCoreLine(line: string): void {
    this.details.push(line);
    if (this.details.length > 200) this.details.shift();
    const order = this.items.map((item) => item.id);
    const rows = applyLine(this.rows, order, line);
    if (rows) this.rows = rows;
    const step = coreStep(line);
    if (step) this.moveOn(step);
  }

  private applyReaderLine(id: ItemId, line: string): void {
    const row = this.rows[id] && applyPackLine(this.rows[id], line);
    if (!row) return;
    this.rows = { ...this.rows, [id]: row };
    const { transfer } = row;
    this.moveOn({ phase: id, part: (transfer?.percent ?? 0) / 100, transfer });
  }

  private moveOn(step: Pick<CoreStep, "phase" | "part" | "transfer">): void {
    this.overall = advance(this.overall, this.items, step);
  }

  get steps(): readonly SetupStep[] {
    return stepsFor(this.existingEngine);
  }

  get listed(): readonly SetupItem[] {
    return this.step === "install" ? this.items : this.plan();
  }

  private plan(): SetupItem[] {
    const items = engineItems(this.downloads);
    if (!this.settings || this.step !== "downloads") return items;
    const { ready, offer } = forSettings(this.settings, this.installedReaders);
    return [...items, ...readerItems(ready ? undefined : offer?.id, this.choices)];
  }

  private pickLanguage(...change: LanguageChange): void {
    if (this.settings) this.settings = applyLanguageSelection(this.settings, ...change);
  }

  private saveLanguages = () => this.settings && savePair(this.settings);
  private async beginInstall(): Promise<void> {
    if (this.working || !this.modelTermsAccepted || !this.settings) return;
    this.items = installItems(this.plan());
    this.overall = notStarted;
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
      if (this.coreMissing) await this.repairCore();
      await this.saveLanguages();
      const pending = this.items.find(
        ({ id, reader }) => !reader && !["done", "skipped"].includes(this.rows[id].state),
      );
      if (pending) this.markActive(pending.id);
      if (!this.engineInstalled) {
        this.overall = { phase: null, percent: this.overall.percent };
        const modelIncluded = this.downloads?.modelBytes === 0;
        await window.TauriBridge.invoke("wizard_install_engine", { modelIncluded });
        this.engineInstalled = true;
        this.rows = finishRequired(this.rows, this.items);
      }
      for (const { id, reader } of this.items) {
        if (!reader || this.rows[id].state === "done" || this.rows[id].state === "skipped")
          continue;
        this.markActive(id);
        this.moveOn({ phase: id });
        await window.TauriBridge.invoke("install_recognition_pack", { id: reader.id });
        this.rows = { ...this.rows, [id]: { state: "done" } };
        await reloadLanguageCatalog();
      }
      await this.verifyReady();
    } catch (error) {
      if (errorMessage(error) === "ENGINE_MODEL_SOURCE_CHANGED") {
        this.downloads = await loadDownloads();
        this.modelTermsAccepted = this.working = false;
        this.step = "downloads";
      } else this.fail(await setupMessage(error));
    }
  }

  private markActive(id: ItemId): void {
    if (this.rows[id]?.state !== "active") this.rows = { ...this.rows, [id]: { state: "active" } };
  }

  private skipReader(id: ItemId): void {
    if (this.working || this.rows[id]?.state !== "failed") return;
    this.rows = { ...this.rows, [id]: { state: "skipped" } };
    void this.runInstall();
  }

  private async verifyReady(): Promise<void> {
    this.stage = "ENGINE_NOT_READY";
    this.moveOn({ phase: "finish" });
    await window.TauriBridge.invoke("wizard_start_service");
    const engine = await window.TauriBridge.invoke<EngineStatus>("refresh_engine_status");
    if (engine.phase !== "ready" || !engine.serviceRunning) throw new Error("ENGINE_NOT_READY");
    this.stage = "";
    if (!this.settings) throw new Error("SETTINGS_UNAVAILABLE");
    await loadLanguageCatalog();
    const { sourceLanguage, targetLanguage } = ensureDistinctLanguagePair(this.settings);
    const input = pickSampleTranslation(sourceLanguage, targetLanguage);
    this.stage = "ENGINE_SAMPLE_TRANSLATION_FAILED";
    this.moveOn({ phase: "finish", part: 0.5 });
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
    this.coreMissing ||= needsProgram(error);
    if (needsEngineInstall(this.supportCode)) this.engineInstalled = false;
    this.rows = failRows(this.rows, this.stage !== "");
    this.error = error || this.supportCode;
    this.details.push(error);
  }

  private reset(existing: boolean): Promise<void> {
    this.modelTermsAccepted = false;
    this.existingEngine = existing;
    this.step = stepsFor(existing)[0];
    this.working = false;
    this.stage = "";
    this.sample = null;
    this.sampleSource = "";
    this.copyState = "idle";
    this.details = [];
    this.choices = new Map();
    this.readersOpen = false;
    this.rows = {};
    this.items = [];
    this.overall = notStarted;
    return this.loadSettings();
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
      await closeSetup(Boolean(this.sample) || this.existingEngine);
    } catch (error) {
      this.error = errorMessage(error);
    }
  }

  /** Leads to the control that the step still needs, and says whether there is one. */
  private askFor(control: string): boolean {
    if (!missingAnswer(this)) return false;
    this.asked = true;
    this.querySelector<HTMLElement>(control)?.focus();
    return true;
  }

  private async go(offset: number): Promise<void> {
    if (offset > 0 && this.askFor(".language-source")) return;
    const next = this.steps[this.steps.indexOf(this.step) + offset];
    if (next === "downloads") {
      this.loading = true;
      this.downloads = await loadDownloads();
      this.loading = false;
      if (this.step !== "languages") return;
    }
    if (next) this.step = next;
  }

  private selectReaders(ids: string[], selected: boolean): void {
    const choices = new Map(this.choices);
    for (const id of ids) choices.set(id, selected);
    this.choices = choices;
  }

  protected render() {
    const actions = {
      retryLoad: () => void (this.unlisten.length ? this.loadSettings() : this.initialize()),
      install: () => {
        if (!this.askFor(".model-consent input")) void this.beginInstall();
      },
      retry: () => void this.runInstall(),
      linkFailed: () => Object.assign(this, { error: "Could not open the link.", supportCode: "" }),
      skipReader: (id: ItemId) => this.skipReader(id),
      copyDetails: () => void this.copyDetails(),
      next: () => this.go(1),
      back: () => this.go(-1),
      close: () => void this.close(),
      acceptModelTerms: (accepted: boolean) => (this.modelTermsAccepted = accepted),
      pickLanguage: (side: LanguageSide, value: string) => this.pickLanguage(side, value),
      swapLanguages: () => this.pickLanguage("swap"),
      toggleReaders: () => (this.readersOpen = !this.readersOpen),
      selectReaders: (ids: string[], selected: boolean) => this.selectReaders(ids, selected),
    };
    return html`
      <div class="wizard-frame">
        <meowcal-titlebar label=${t("Meowcal Sub Setup")} no-maximize></meowcal-titlebar>
        ${renderStep(this, actions)} ${renderFooter(this, actions)}
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "meowcal-setup": MeowcalSetup;
  }
}
