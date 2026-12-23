import { describeError } from "./error-copy";
import { setupFailureText, unsupportedPc } from "./setup-failure";
import { t } from "../i18n";
import { html, nothing, type TemplateResult } from "lit";
import type { AppSettings } from "./contracts";
import { icon } from "./icons";
import { renderModelLicense, renderProvider } from "./model-license";
import { isSourceLanguage, languages, sourceLanguages } from "./languages";
import type { LanguageSide } from "./language-search";
import {
  formatBytes,
  totalBytes,
  type ItemId,
  type ItemProgress,
  type SetupItem,
  type SetupStep,
} from "./setup-plan";
import { downloadList, installRow } from "./setup-items-view";
import "./language-pair-picker";
import "./usage-statistics";

export interface SampleResult {
  translatedText?: string;
  latencyMs?: number;
}

export type CopyState = "idle" | "copied" | "failed";

export interface SetupView {
  step: SetupStep;
  steps: readonly SetupStep[];
  settings: AppSettings | null;
  loading: boolean;
  working: boolean;
  error: string | null;
  supportCode: string;
  stage: string;
  sample: SampleResult | null;
  sampleSource: string;
  copyState: CopyState;
  modelTermsAccepted: boolean;
  existingEngine: boolean;
  items: readonly SetupItem[];
  readersOpen: boolean;
  rows: Readonly<Record<string, ItemProgress>>;
}

export interface SetupActions {
  retryLoad(): void;
  install(): void;
  retry(): void;
  skipReader(id: ItemId): void;
  copyDetails(): void;
  next(): void;
  back(): void;
  close(): void;
  acceptModelTerms(accepted: boolean): void;
  pickLanguage(side: LanguageSide, value: string): void;
  swapLanguages(): void;
  toggleReaders(): void;
  selectReaders(ids: string[], selected: boolean): void;
}

const copyLabels: Record<CopyState, string> = {
  idle: "Copy details",
  copied: "Copied",
  failed: "Couldn’t copy",
};

function heading(title: string, lead?: string): TemplateResult {
  return html`<h1 tabindex="-1">${title}</h1>
    ${lead ? html`<p class="wizard-lead">${lead}</p>` : nothing}`;
}

/** The raw message behind a code stays out of the text; an install keeps it in the copied details. */
function setupErrorText({ error, supportCode: code, stage }: SetupView): string {
  const message = error ?? "";
  return code ? setupFailureText(code, message, stage) : describeError(message).text;
}

function supportBadge({ supportCode: code }: SetupView): TemplateResult | typeof nothing {
  return code ? html`<code class="support-code support-code-badge">${code}</code>` : nothing;
}

function errorNote(view: SetupView): TemplateResult | typeof nothing {
  return view.error
    ? html`<div class="error-box" role="alert">
        ${icon("alert")}
        <span class="support-message">
          <span class="support-message-text">${setupErrorText(view)}</span>
          ${supportBadge(view)}
        </span>
      </div>`
    : nothing;
}

function loadingSettings(): TemplateResult {
  return html`<section class="wizard-content">
    <p class="wizard-loading">${t("Loading settings…")}</p>
  </section>`;
}

function welcome(view: SetupView): TemplateResult {
  const stages = [
    [t("Choose your languages"), t("The language you watch and the one you read.")],
    [t("Review the downloads"), t("Each item and its size, before anything downloads.")],
    [t("Install and test"), t("Setup checks the engine with a sample translation.")],
  ];
  return html`<section class="wizard-content">
    ${heading(
      t("Welcome to Meowcal Sub"),
      t("Meowcal Sub reads subtitles on your screen and translates them on this PC."),
    )}
    <div class="wizard-body">
      <ol class="setup-stages">
        ${stages.map(
          ([title, detail], index) =>
            html`<li>
              <span class="setup-stage-number" aria-hidden="true">${index + 1}</span>
              <span><strong>${title}</strong><small>${detail}</small></span>
            </li>`,
        )}
      </ol>
      ${errorNote(view)}
    </div>
  </section>`;
}

function chooseLanguages(view: SetupView, actions: SetupActions): TemplateResult {
  const settings = view.settings;
  if (!settings) return loadingSettings();
  return html`<section class="wizard-content">
    ${heading(
      t("Choose your languages"),
      t(
        "Meowcal Sub reads subtitles in the first language and translates them into the second. You can change them later on Home.",
      ),
    )}
    <div class="wizard-body setup-languages">
      <meowcal-language-pair
        .sources=${sourceLanguages}
        .targets=${languages}
        .blockedTarget=${isSourceLanguage(settings.targetLanguage) ? "" : settings.sourceLanguage}
        .source=${settings.sourceLanguage}
        .target=${settings.targetLanguage}
        ?disabled=${!languages.length}
        .onPick=${actions.pickLanguage}
        .onSwap=${actions.swapLanguages}
      ></meowcal-language-pair>
      ${errorNote(view)}
    </div>
  </section>`;
}

function reviewDownloads(view: SetupView, actions: SetupActions): TemplateResult {
  if (!view.settings) return loadingSettings();
  const total = formatBytes(totalBytes(view.items));
  const approximate = view.items.some((item) => item.approximate);
  return html`<section class="wizard-content">
    ${heading(
      t("Review the downloads"),
      approximate
        ? t("Total download: about {size}", { size: total })
        : t("Total download: {size}", { size: total }),
    )}
    <div class="wizard-body">
      <ul class="setup-items" aria-label=${t("Downloads")}>
        ${downloadList(view, actions)}
      </ul>
      <label class="model-consent">
        <input
          type="checkbox"
          .checked=${view.modelTermsAccepted}
          @change=${(event: Event) =>
            actions.acceptModelTerms((event.target as HTMLInputElement).checked)}
        />
        <span>${t("I agree to the model license and usage terms.")}</span>
      </label>
      <div class="model-disclosure">${renderProvider()} ${renderModelLicense()}</div>
      ${errorNote(view)}
    </div>
  </section>`;
}

function install(view: SetupView, actions: SetupActions): TemplateResult {
  const failed = Boolean(view.error) && !view.working;
  const readerFailed = view.items.some(
    ({ reader, id }) => reader && view.rows[id]?.state === "failed",
  );
  return html`<section class="wizard-content">
    ${heading(
      failed ? t("Setup couldn’t finish") : t("Installing"),
      failed
        ? unsupportedPc(view.supportCode)
          ? undefined
          : t("Finished items stay installed. Try again to continue where it stopped.")
        : t("You can keep using this PC while Setup works."),
    )}
    <div class="wizard-body">
      <ul class="setup-items" aria-label=${t("Install progress")}>
        ${view.items.map((item) =>
          installRow(item, view.rows[item.id] ?? { state: "waiting" }, view, actions),
        )}
      </ul>
      ${
        !failed
          ? nothing
          : html`<div class="error-box" role="alert">
              ${icon("alert")}
              <span class="support-message-text">${setupErrorText(view)}</span>
              <div class="error-actions">
                ${
                  // The reader's row carries Retry and Skip; the engine is already installed.
                  readerFailed
                    ? nothing
                    : html`<button
                        class="primary-button compact"
                        type="button"
                        @click=${actions.retry}
                      >
                        ${icon("redo")}${t("Try again")}
                      </button>`
                }
                <button class="secondary-button" type="button" @click=${actions.copyDetails}>
                  ${icon(view.copyState === "copied" ? "check" : "copy")}${t(copyLabels[view.copyState])}
                </button>
                ${supportBadge(view)}
              </div>
            </div>`
      }
    </div>
  </section>`;
}

function finish(view: SetupView): TemplateResult {
  const latency = view.sample?.latencyMs;
  return html`<section class="wizard-content">
    ${icon("check-circle", "finish-mark")}
    ${
      view.existingEngine
        ? heading(t("Existing setup detected"))
        : heading(
            t("Ready to watch"),
            latency
              ? t("A sample translation ran on this PC in {latency} ms.", { latency })
              : t("A sample translation ran on this PC."),
          )
    }
    <div class="wizard-body">
      ${
        view.existingEngine
          ? nothing
          : html`
              <div class="setup-sample">
                <small>${view.sampleSource}</small><span>${view.sample?.translatedText}</span>
              </div>
              <meowcal-usage surface="setup"></meowcal-usage>
            `
      }
      ${errorNote(view)}
    </div>
  </section>`;
}

export function renderStep(view: SetupView, actions: SetupActions): TemplateResult {
  switch (view.step) {
    case "welcome":
      return welcome(view);
    case "languages":
      return chooseLanguages(view, actions);
    case "downloads":
      return reviewDownloads(view, actions);
    case "install":
      return install(view, actions);
    default:
      return finish(view);
  }
}

function quietAction(view: SetupView, actions: SetupActions): TemplateResult {
  if (view.step === "ready") return html`<span></span>`;
  if (view.step === "languages" || view.step === "downloads") {
    return html`<button class="quiet-button" type="button" @click=${actions.back}>
      ${t("Back")}
    </button>`;
  }
  const label = view.step === "install" && !view.working ? t("Cancel setup") : t("Cancel");
  return html`<button
    class="quiet-button"
    type="button"
    @click=${actions.close}
    ?disabled=${view.working}
  >
    ${label}
  </button>`;
}

function primaryAction(view: SetupView, actions: SetupActions): TemplateResult {
  if (view.step === "welcome") {
    return html`<button
      class="primary-button compact"
      type="button"
      ?disabled=${view.loading}
      @click=${view.settings ? actions.next : actions.retryLoad}
    >
      ${view.loading ? t("Checking this PC…") : view.settings ? t("Continue") : t("Try again")}
      ${icon(view.loading ? "spinner" : view.settings ? "arrow-right" : "redo", view.loading ? "spin" : "")}
    </button>`;
  }
  if (view.step === "languages") {
    return html`<button
      class="primary-button compact"
      type="button"
      ?disabled=${!view.settings?.sourceLanguage}
      @click=${actions.next}
    >
      ${t("Continue")} ${icon("arrow-right")}
    </button>`;
  }
  if (view.step === "downloads") {
    return html`<button
      class="primary-button compact"
      type="button"
      @click=${actions.install}
      ?disabled=${!view.settings || !view.modelTermsAccepted}
    >
      ${t("Install")} ${icon("arrow-right")}
    </button>`;
  }
  if (view.step === "install") {
    return view.working
      ? html`<button class="primary-button compact" type="button" disabled>
          ${icon("spinner", "spin")}${t("Setting up…")}
        </button>`
      : html`<span></span>`;
  }
  return html`<button class="primary-button compact" type="button" @click=${actions.close}>
    ${t("Open app")} ${icon("arrow-right")}
  </button>`;
}

export function renderFooter(view: SetupView, actions: SetupActions): TemplateResult {
  const index = view.steps.indexOf(view.step) + 1;
  const total = view.steps.length;
  const label = t("Step {step} of {total}", { step: index, total });
  return html`<footer class="wizard-footer" aria-label=${label}>
    ${quietAction(view, actions)}
    ${
      total < 2
        ? nothing
        : html`<div class="step-indicator">
            <span>${label}</span>
            <span class="step-dots" aria-hidden="true">
              ${view.steps.map(
                (_, position) =>
                  html`<i
                    class=${position + 1 === index ? "current" : position + 1 < index ? "done" : ""}
                  ></i>`,
              )}
            </span>
          </div>`
    }
    ${primaryAction(view, actions)}
  </footer>`;
}
