import { t } from "../i18n";
import { html, nothing, type TemplateResult } from "lit";
import type { HomePresentation, UiSnapshot } from "./contracts";
import { visibleSupportCode } from "./error-copy";

import { forSettings, upgradeHint, packLabel } from "./recognition";
import { icon } from "./icons";
import { isSessionLocked } from "./home-state";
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
import { acknowledgeFindHint, showsFindHint } from "./find-subtitles-hint";
import type { LanguageSide } from "./language-search";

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
  onLanguage(side: LanguageSide, value: string): void;
  onSwap(): void;
  onPrimary(): void;
  onStartSaved(): void;
  onFindSubtitles(enabled: boolean): void;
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

export function renderHome(
  snapshot: UiSnapshot,
  presentation: HomePresentation,
  actions: HomeActions,
): TemplateResult {
  const selecting = snapshot.busy === "selecting";
  const busy = presentation.actionIcon === "spinner";
  const locked = snapshot.settingsRead !== "ready" || (!selecting && isSessionLocked(snapshot));
  const starting = presentation.action === "start";
  const finds = snapshot.settings.findSubtitles;
  const hasLastAreas = starting && snapshot.lastAreas === true;
  const shortcuts = snapshot.shortcuts?.active ? snapshot.shortcuts.config : null;
  const primaryShortcut =
    starting && !selecting
      ? finds
        ? shortcuts?.startSaved
        : shortcuts?.selectArea
      : presentation.action === "stop"
        ? shortcuts?.startSaved
        : undefined;

  const { settings } = snapshot;
  const hint = snapshot.running
    ? upgradeHint(settings.sourceLanguage, snapshot.readerSession)
    : undefined;
  const collision = applyLanguageSelection(settings, "target", settings.sourceLanguage);

  return html`
    <main class="screen home-screen" aria-labelledby="home-title" ?inert=${selecting}>
      <div class="home-content">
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
          ${
            presentation.description
              ? html`<p class="home-description">${presentation.description}</p>`
              : nothing
          }
        </div>

        <section class="session-panel" aria-label=${t("Subtitle session")}>
          <meowcal-language-pair
            .sources=${sourceLanguages}
            .targets=${languages}
            .blockedTarget=${isSourceLanguage(collision.sourceLanguage) ? "" : settings.sourceLanguage}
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
        <div class=${hasLastAreas ? "home-actions has-last-areas" : "home-actions"}>
          ${
            hasLastAreas
              ? html`<button
                  class="primary-button home-last-action"
                  type="button"
                  @click=${actions.onStartSaved}
                  aria-keyshortcuts=${(!finds && shortcuts?.startSaved.replace("Ctrl+", "Control+")) || nothing}
                  ?disabled=${presentation.actionDisabled || snapshot.settingsRead !== "ready"}
                >
                  ${icon("area")}<span>${t("Use last areas")}</span>
                  ${!finds && shortcuts ? html`<kbd class="home-shortcut" aria-hidden="true">${shortcuts.startSaved}</kbd>` : nothing}
                </button>`
              : nothing
          }
          <button
            class="primary-button home-action"
            type="button"
            @click=${actions.onPrimary}
            aria-keyshortcuts=${primaryShortcut?.replace("Ctrl+", "Control+") ?? nothing}
            ?disabled=${presentation.actionDisabled || (snapshot.settingsRead !== "ready" && presentation.action !== "stop")}
          >
            ${icon(presentation.actionIcon, busy ? "spin" : "")}
            <span>${presentation.actionLabel}</span>
            ${primaryShortcut ? html`<kbd class="home-shortcut" aria-hidden="true">${primaryShortcut}</kbd>` : nothing}
          </button>
        </div>
        ${
          starting
            ? html`<label class="home-find">
                <span>${t("Find subtitles automatically")}</span>
                <input
                  class="switch"
                  type="checkbox"
                  role="switch"
                  .checked=${finds}
                  ?disabled=${locked || presentation.actionDisabled}
                  @change=${(event: Event) =>
                    actions.onFindSubtitles((event.target as HTMLInputElement).checked)}
                />
              </label>`
            : nothing
        }
        ${
          starting && showsFindHint(snapshot)
            ? html`<p class="support-line find-hint" role="status">
                ${t(
                  "Press Start and Meowcal Sub finds the subtitles on your screen. You can add, move or remove areas while it runs.",
                )}
                <button
                  type="button"
                  class="link-button"
                  @click=${() => {
                    acknowledgeFindHint();
                    actions.onHintAcknowledged();
                  }}
                >
                  ${t("Got it")}
                </button>
              </p>`
            : nothing
        }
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
