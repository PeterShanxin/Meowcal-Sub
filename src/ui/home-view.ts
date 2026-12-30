import { t } from "../i18n";
import { html, nothing, type TemplateResult } from "lit";
import type { HomePresentation, UiSnapshot } from "./contracts";
import { visibleSupportCode } from "./error-copy";

import { forSettings, upgradeHint, packLabel } from "./recognition";
import { icon } from "./icons";
import { isSessionLocked, operationReason, settingsReadReason } from "./home-state";
import type { LitElement } from "lit";
import type { AppController } from "./app-controller";
import { showModalFrom } from "./motion";
import {
  languageLabel,
  sameLanguage,
  applyLanguageSelection,
  isSourceLanguage,
  languages,
  sourceLanguages,
} from "./languages";
import "./language-pair-picker";
import "./usage-statistics";
import { SETUP_DONE_KEY } from "./setup-plan";
import { acknowledgeCaptureBorderHint, showsCaptureBorderHint } from "./capture-border-hint";
import { renderSettingsRecovery } from "./settings-recovery";
import { pendingSettingsRecovery } from "./settings-recovery-state";
import type { LanguageSide } from "./language-search";
import "./choice-menu";
import "./home-art";
import { homeArt } from "./home-art";
import { greetingLine } from "./home-greeting";

export function renderToastMessage(text: string, snapshot: UiSnapshot) {
  const error =
    snapshot.error ??
    (snapshot.settingsSave.kind === "error" ? snapshot.settingsSave.message : null);
  const captureFault = snapshot.captureFault;
  const captureCode =
    snapshot.error && captureFault?.message === snapshot.error ? captureFault.code : undefined;
  const code = error ? (visibleSupportCode(captureCode) ?? visibleSupportCode(error)) : undefined;
  return html`<span class="toast-message support-message">
    <span class="support-message-text">${t(text)}</span>
    ${code && !text.includes(code) ? html`<code class="support-code support-code-badge">${code}</code>` : nothing}
  </span>`;
}

interface HomeActions {
  onInstallReader(): void;
  onDismissReader(): void;
  onHintAcknowledged(): void;
  onError(error: string): void;
  onLanguage(side: LanguageSide, value: string): void;
  onSwap(): void;
  onPrimary(): void;
  onLocate(): void;
  onStartSaved(): void;
  onChooseFinding(event: Event): void;
  onFinding(automatic: boolean, origin: Element): void;
  onReport(): void;
  onStopAndRepair(): void;
}

/** Ask only on an explicit source pick, never on startup, refresh or target edits. */
export async function pickLanguage(
  host: LitElement,
  controller: AppController,
  side: LanguageSide,
  value: string,
) {
  const previous = controller.current().settings.sourceLanguage;
  const saved = controller.setLanguage(side, value);
  if (side === "source" && !sameLanguage(previous, value)) {
    await host.updateComplete;
    const dialog = host.querySelector<HTMLDialogElement>("#reader-offer");
    if (dialog && !dialog.open && sameLanguage(value, controller.current().settings.sourceLanguage))
      showModalFrom(dialog, host.querySelector(".language-source"));
  }
  await saved;
}

function readerOffer(snapshot: UiSnapshot, actions: HomeActions) {
  if (snapshot.running || snapshot.busy !== "idle" || snapshot.settingsRead !== "ready")
    return nothing;
  const { ready, offer } = forSettings(snapshot.settings, snapshot.ocrLanguages);
  if (!offer) return nothing;
  return html`<dialog
    id="reader-offer"
    class="feedback-confirm"
    aria-labelledby="reader-offer-title"
  >
    <header class="feedback-header">
      <h2 id="reader-offer-title">
        ${t("Install a reader for {language}?", { language: languageLabel(snapshot.settings.sourceLanguage) })}
      </h2>
    </header>
    <div class="feedback-confirm-body">
      <p>
        ${ready ? t("You can keep using the current reader if you skip this download.") : t("This language needs the reader before translation can start.")}
      </p>
    </div>
    <footer>
      <button
        type="button"
        class="secondary-button"
        @click=${(event: Event) => (event.currentTarget as HTMLElement).closest("dialog")?.close()}
      >
        ${t("Not now")}
      </button>
      <button
        type="button"
        class="primary-button compact"
        @click=${(event: Event) => {
          (event.currentTarget as HTMLElement).closest("dialog")?.close();
          actions.onInstallReader();
        }}
      >
        ${packLabel(offer)}
      </button>
    </footer>
  </dialog>`;
}

function findingLine(finds: boolean, actions: HomeActions) {
  return html`<p class="home-mode">
    ${finds ? t("Finding subtitles automatically") : t("Drawing the subtitle area yourself")}
    <span aria-hidden="true">·</span>
    <button type="button" class="link-button" @click=${actions.onChooseFinding}>
      ${finds ? t("Change") : t("Try automatic finding (Beta)")}
    </button>
  </p>`;
}

function findingMenu(finds: boolean, actions: HomeActions) {
  return html`<div class="home-finding">
    ${icon("area")}
    <meowcal-choice-menu
      .label=${t("How to find subtitles")}
      .value=${finds ? "find" : "draw"}
      .choices=${[
        {
          value: "find",
          name: t("Find subtitles automatically"),
          detail: t("Start looks over the screen and opens subtitle areas for you"),
        },
        {
          value: "draw",
          name: t("Draw the subtitle area"),
          detail: t("You draw a box around the subtitles"),
        },
      ]}
      .onPick=${(value: string) =>
        actions.onFinding(value === "find", document.querySelector(".home-finding button")!)}
    ></meowcal-choice-menu>
  </div>`;
}

export function renderHome(
  snapshot: UiSnapshot,
  presentation: HomePresentation,
  actions: HomeActions,
): TemplateResult {
  const recovery = presentation.action === "repairFolder";
  const percent = recovery ? snapshot.engine?.repairPercent : null;
  const small =
    recovery &&
    ((snapshot.engine?.missingDrive && snapshot.engine.repairBytes != null) || percent != null);
  const selecting = snapshot.busy === "selecting";
  const busy = presentation.actionIcon === "spinner";
  const locked = snapshot.settingsRead !== "ready" || (!selecting && isSessionLocked(snapshot));
  const starting = presentation.action === "start";
  const finds = snapshot.settings.findSubtitles;
  const hasLastAreas = starting && snapshot.lastAreas === true;
  const { shortcuts } = snapshot;
  const selectShortcut = shortcuts?.selectActive ? shortcuts.config.selectArea : undefined;
  const savedShortcut = shortcuts?.savedActive ? shortcuts.config.startSaved : undefined;
  const primaryShortcut =
    starting && !selecting
      ? selectShortcut
      : presentation.action === "stop"
        ? savedShortcut
        : undefined;

  const { settings } = snapshot;
  const loading = snapshot.settingsRead === "loading";
  // Until settings arrive, the window already wears the last applied theme.
  const family = loading ? document.documentElement.dataset.family : settings.appearance.family;
  const sketch = family === "sketch";
  const hint = snapshot.running
    ? upgradeHint(settings.sourceLanguage, snapshot.readerSession)
    : undefined;
  const { sourceLanguage, targetLanguage } = settings;
  const longPair = `${languageLabel(sourceLanguage)}${languageLabel(targetLanguage)}`.length > 30;
  const readReason = settingsReadReason(snapshot);
  const languageReason =
    readReason ||
    (!languages.length
      ? presentation.action === "repair"
        ? presentation.description
        : t("The subtitle language list is unavailable.")
      : snapshot.running && snapshot.busy !== "stopping"
        ? t("Change languages on the translation island, or stop translation first.")
        : locked
          ? presentation.description || operationReason(snapshot)
          : "");
  const actionReason =
    presentation.actionDisabled && snapshot.busy === "saving" ? operationReason(snapshot) : "";
  const description = languageReason || (actionReason ? "" : presentation.description);
  const actionDescription = actionReason
    ? "operation-reason"
    : (readReason && presentation.action !== "stop") || (presentation.actionDisabled && description)
      ? "home-description"
      : nothing;
  const collision = applyLanguageSelection(settings, "target", settings.sourceLanguage);

  const heading = html`
    <div class="home-title">
      <h1
        id="home-title"
        class=${presentation.action === "installOcr" ? "home-title-compact" : nothing}
        tabindex="-1"
        aria-live="polite"
      >
        ${presentation.title}
      </h1>
    </div>
    <div class="home-description-slot">
      ${actionReason ? html`<p class="home-description" id="operation-reason">${actionReason}</p>` : nothing}
      ${
        description
          ? html`<p class="home-description" id="home-description">${description}</p>`
          : nothing
      }
    </div>
  `;

  return html`
    <main class="screen home-screen" aria-labelledby="home-title" ?inert=${selecting}>
      <div class="home-content">
        ${renderSettingsRecovery(snapshot, actions.onHintAcknowledged, actions.onError)}
        ${
          sketch
            ? html`<div class="home-heading">
                <meowcal-art
                  aria-hidden="true"
                  .name=${homeArt(presentation.state, greetingLine())}
                ></meowcal-art>
                <div class="home-copy">${heading}</div>
              </div>`
            : heading
        }

        <section
          class="session-panel"
          ?data-loading=${loading}
          ?data-long=${longPair}
          aria-label=${t("Subtitle session")}
        >
          <meowcal-language-pair
            .sources=${sourceLanguages}
            .targets=${languages}
            .blockedTarget=${isSourceLanguage(collision.sourceLanguage) ? "" : settings.sourceLanguage}
            .describedBy=${languageReason ? "home-description" : ""}
            swap-hint-id="swap-reason"
            .onSwap=${actions.onSwap}
            .source=${settings.sourceLanguage}
            .target=${settings.targetLanguage}
            ?disabled=${locked || !languages.length}
            .onPick=${actions.onLanguage}
          ></meowcal-language-pair>
        </section>
        ${
          hint
            ? html`<p class="support-line">
                <button
                  type="button"
                  class="link-button"
                  aria-describedby=${snapshot.busy !== "idle" ? actionDescription : nothing}
                  ?disabled=${snapshot.busy !== "idle"}
                  @click=${actions.onInstallReader}
                >
                  ${packLabel(hint.pack)}
                </button>
                <button type="button" class="link-button" @click=${actions.onDismissReader}>
                  ${t("Dismiss")}
                </button>
              </p>`
            : nothing
        }
        <div
          class=${hasLastAreas ? "home-actions has-last-areas" : recovery ? "home-actions home-recovery" : "home-actions"}
        >
          ${
            percent != null
              ? html`<div class="repair-meter-row">
                  <progress
                    aria-labelledby="home-title"
                    max="100"
                    value=${percent === "checking" ? nothing : percent}
                  ></progress>
                  ${percent === "checking" ? nothing : html`<span>${percent}%</span>`}
                </div>`
              : nothing
          }
          <button
            class=${small ? "link-button home-action" : "primary-button home-action"}
            type="button"
            @click=${actions.onPrimary}
            aria-describedby=${actionDescription}
            aria-keyshortcuts=${primaryShortcut?.replace("Ctrl+", "Control+") ?? nothing}
            ?disabled=${presentation.actionDisabled || (snapshot.settingsRead !== "ready" && presentation.action !== "stop")}
          >
            ${small ? nothing : icon(presentation.actionIcon, busy ? "spin" : "")}
            <span>${presentation.actionLabel}</span>
            ${primaryShortcut ? html`<kbd class="home-shortcut" aria-hidden="true">${primaryShortcut}</kbd>` : nothing}
          </button>
          ${
            hasLastAreas
              ? html`<button
                  class="primary-button home-last-action"
                  type="button"
                  aria-describedby=${actionDescription}
                  @click=${actions.onStartSaved}
                  aria-keyshortcuts=${savedShortcut?.replace("Ctrl+", "Control+") ?? nothing}
                  ?disabled=${presentation.actionDisabled || snapshot.settingsRead !== "ready"}
                >
                  ${icon(sketch ? "history" : "area")}<span>${t("Use last areas")}</span>
                  ${savedShortcut ? html`<kbd class="home-shortcut" aria-hidden="true">${savedShortcut}</kbd>` : nothing}
                </button>`
              : nothing
          }
          ${
            recovery && percent == null
              ? html`<button
                  type="button"
                  class="link-button"
                  ?disabled=${snapshot.busy !== "idle" || locked}
                  @click=${actions.onLocate}
                >
                  ${t("Choose folder")}
                </button>`
              : nothing
          }
        </div>
        ${starting ? (sketch ? findingMenu(finds, actions) : findingLine(finds, actions)) : nothing}
        ${
          showsCaptureBorderHint(snapshot)
            ? html`<p class="support-line capture-border-hint" role="status">
                ${t(
                  "Windows 10 shows a yellow border around the screen while Meowcal Sub reads subtitles. This is a Windows limitation and does not affect recognition.",
                )}
                <button
                  type="button"
                  class="link-button"
                  @click=${() => {
                    acknowledgeCaptureBorderHint();
                    actions.onHintAcknowledged();
                  }}
                >
                  ${t("Got it")}
                </button>
              </p>`
            : nothing
        }
        ${
          presentation.supportLine ||
          presentation.supportCode ||
          presentation.action === "repair" ||
          snapshot.captureWarning
            ? html`<p class=${`support-line tone-${presentation.supportTone}`}>
                ${presentation.supportLine}
                ${
                  presentation.supportCode
                    ? html`<span class="support-code">${presentation.supportCode}</span>`
                    : nothing
                }
                ${snapshot.captureWarning && /OCR language .* is not installed/i.test(snapshot.captureWarning) ? html`<button type="button" class="link-button" @click=${actions.onStopAndRepair}>${t(snapshot.running ? "Stop and repair" : "Check & Repair")}</button>` : nothing}
                ${presentation.action === "repair" || snapshot.captureWarning ? html`<button type="button" class="link-button feedback-error" @click=${actions.onReport}>${t("Report error")}</button>` : nothing}
              </p>`
            : nothing
        }
        ${
          presentation.action === "start" &&
          snapshot.busy === "idle" &&
          !pendingSettingsRecovery(snapshot) &&
          snapshot.settingsRead === "ready" &&
          localStorage.getItem(SETUP_DONE_KEY) === "true"
            ? html`<meowcal-usage surface="home"></meowcal-usage>`
            : nothing
        }
      </div>
    </main>
    ${readerOffer(snapshot, actions)}
  `;
}
