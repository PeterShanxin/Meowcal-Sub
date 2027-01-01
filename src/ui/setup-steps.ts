import { appFilesButton } from "./app-files";
import { describeError } from "./error-copy";
import { firstSessionText } from "./home-state";
import { appFilesLink, setupFailureText, unsupportedPc } from "./setup-failure";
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
import { downloadList, installRow, overallProgress } from "./setup-items-view";
import type { Overall } from "./setup-overall";
import { drawing, heading } from "./setup-heading";
import "./language-pair-picker";
import type { UsageConsent } from "./usage-consent";

export interface SampleResult {
  translatedText?: string;
}

export type CopyState = "idle" | "copied" | "failed";

export interface SetupView {
  step: SetupStep;
  steps: readonly SetupStep[];
  settings: AppSettings | null;
  loading: boolean;
  /** What a long load is doing, or empty. */
  loadingLabel: string;
  /** The app's own Core is missing or damaged, so another try repairs it first. */
  coreMissing: boolean;
  working: boolean;
  error: string | null;
  supportCode: string;
  stage: string;
  sample: SampleResult | null;
  sampleSource: string;
  copyState: CopyState;
  modelTermsAccepted: boolean;
  existingEngine: boolean;
  /** The downloads that the user reviews, or what the install works through. */
  listed: readonly SetupItem[];
  readersOpen: boolean;
  rows: Readonly<Record<string, ItemProgress>>;
  overall: Overall;
  /** The user pressed the main button before the step was answered. */
  asked: boolean;
  /** The question of the last step, whether to share statistics. */
  usage: UsageConsent;
}

export interface SetupActions {
  retryLoad(): void;
  install(): void;
  retry(): void;
  linkFailed(): void;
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
    ${drawing("birds")}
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
    <div class="wizard-body setup-languages" ?data-asked=${view.asked}>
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
  const total = formatBytes(totalBytes(view.listed));
  const approximate = view.listed.some((item) => item.approximate);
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
      <label class="model-consent" ?data-asked=${view.asked}>
        <input
          type="checkbox"
          .checked=${view.modelTermsAccepted}
          @change=${(event: Event) =>
            actions.acceptModelTerms((event.target as HTMLInputElement).checked)}
        />
        <span>${t("I agree to the model license and usage terms.")}</span>
      </label>
      <div class="model-disclosure">
        <p>${t("The AI translation model comes from Tencent, so its terms come first.")}</p>
        ${renderProvider()} ${renderModelLicense()}
      </div>
      ${errorNote(view)}
    </div>
  </section>`;
}

function install(view: SetupView, actions: SetupActions): TemplateResult {
  const failed = Boolean(view.error) && !view.working;
  const link = appFilesLink(view.supportCode, view.error);
  const readerFailed = view.listed.some(
    ({ reader, id }) => reader && view.rows[id]?.state === "failed",
  );
  return html`<section class="wizard-content">
    ${heading(
      failed ? t("Setup couldn’t finish") : t("Installing"),
      failed
        ? unsupportedPc(view.supportCode) || link
          ? undefined
          : t("Finished items stay installed. Try again to continue where it stopped.")
        : t("You can keep using this PC while Setup works."),
    )}
    <div class="wizard-body">
      ${failed ? nothing : overallProgress(view.overall)}
      <ul class="setup-items" aria-label=${t("Setup items")}>
        ${view.listed.map((item) =>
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
                  // A failed reader's row carries Retry and Skip; the engine is already installed.
                  appFilesButton(link, actions.linkFailed) ??
                  (readerFailed
                    ? nothing
                    : html`<button
                        class="primary-button compact"
                        type="button"
                        @click=${actions.retry}
                      >
                        ${icon(view.coreMissing ? "wrench" : "redo")}
                        ${t(view.coreMissing ? "Repair" : "Try again")}
                      </button>`)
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
  return html`<section class="wizard-content">
    ${drawing("popcorn")}${icon("check-circle", "finish-mark")}
    ${
      view.existingEngine
        ? heading(t("Existing setup detected"))
        : heading(t("Setup is done"), firstSessionText(view.settings?.findSubtitles === true))
    }
    <div class="wizard-body">
      ${
        view.existingEngine
          ? nothing
          : html`
              <figure class="setup-sample">
                <figcaption>${t("Test translation")}</figcaption>
                <p>${view.sampleSource}</p>
                <p><strong>${view.sample?.translatedText}</strong></p>
              </figure>
              ${view.usage.question()}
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

/** What the step still needs from the user before its main button works, or "". */
export function missingAnswer({
  step,
  settings,
  modelTermsAccepted,
}: Pick<SetupView, "step" | "settings" | "modelTermsAccepted">): string {
  if (step === "languages" && settings && !settings.sourceLanguage)
    return t("Choose the original subtitle language first.");
  if (step === "downloads" && !modelTermsAccepted) return t("Agree to the terms first.");
  return "";
}

/**
 * The main button of a step that asks something. Until the answer is there, the
 * button says what is missing. It can still be pressed: that leads to the answer.
 */
function answerFirst(view: SetupView, label: string, action: () => void): TemplateResult {
  const missing = missingAnswer(view);
  return html`<div class="wizard-action">
    ${missing ? html`<span id="setup-missing">${missing}</span>` : nothing}
    <button
      class="primary-button compact"
      type="button"
      ?disabled=${!view.settings || view.loading}
      aria-disabled=${missing ? "true" : nothing}
      aria-describedby=${missing ? "setup-missing" : nothing}
      @click=${action}
    >
      ${view.loading ? t("Checking files…") : label} ${icon("arrow-right")}
    </button>
  </div>`;
}

function primaryAction(view: SetupView, actions: SetupActions): TemplateResult {
  const link = appFilesLink(view.supportCode, view.error);
  if (view.step === "welcome" || (view.step === "ready" && link)) {
    return (
      appFilesButton(link, actions.linkFailed) ??
      html`<button
        class="primary-button compact"
        type="button"
        ?disabled=${view.loading}
        @click=${view.settings ? actions.next : actions.retryLoad}
      >
        ${view.loading ? view.loadingLabel || t("Checking this PC…") : view.settings ? t("Continue") : t(view.coreMissing ? "Repair" : "Try again")}
        ${icon(view.loading ? "spinner" : view.settings ? "arrow-right" : view.coreMissing ? "wrench" : "redo", view.loading ? "spin" : "")}
      </button>`
    );
  }
  if (view.step === "languages") return answerFirst(view, t("Continue"), actions.next);
  if (view.step === "downloads") return answerFirst(view, t("Install"), actions.install);
  if (view.step === "install") {
    return view.working
      ? html`<button class="primary-button compact" type="button" disabled>
          ${icon("spinner", "spin")}${view.loadingLabel || t("Setting up…")}
        </button>`
      : html`<span></span>`;
  }
  if (view.usage.due) return view.usage.answers();
  return html`<button class="primary-button compact" type="button" @click=${actions.close}>
    ${t("Open app")} ${icon("arrow-right")}
  </button>`;
}

export function renderFooter(view: SetupView, actions: SetupActions): TemplateResult {
  // The pages before and after are no steps, so the count is that of the welcome list.
  const steps = view.steps.filter((step) => step !== "welcome" && step !== "ready");
  const index = steps.findIndex((step) => step === view.step) + 1;
  const label = t("Step {step} of {total}", { step: index, total: steps.length });
  return html`<footer class="wizard-footer" aria-label=${index ? label : nothing}>
    ${quietAction(view, actions)}
    ${
      !index
        ? nothing
        : html`<div class="step-indicator">
            <span>${label}</span>
            <span class="step-dots" aria-hidden="true">
              ${steps.map(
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
