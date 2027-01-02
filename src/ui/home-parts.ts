import { html, nothing } from "lit";
import { t } from "../i18n";
import { acknowledgeCaptureBorderHint, showsCaptureBorderHint } from "./capture-border-hint";
import "./choice-menu";
import type { HomePresentation, UiSnapshot } from "./contracts";
import { dueTour } from "./feature-tour-state";
import { icon } from "./icons";
import { languageLabel } from "./languages";
import type { LanguageSide } from "./language-search";
import { forSettings, packLabel, upgradeHint } from "./recognition";
import { pendingSettingsRecovery } from "./settings-recovery-state";
import { SETUP_DONE_KEY } from "./setup-plan";
import type { ThemeNotice } from "./theme";
import { showsThemeNotice, themeNoticeDue } from "./theme-notice";
import "./usage-statistics";

/** The parts of Home that every theme shows, whatever it does with the page around them. */

export interface HomeActions {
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
  onThemeNotice(outcome: ThemeNotice): void;
}

export function readerOffer(snapshot: UiSnapshot, actions: HomeActions) {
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

export function findingLine(finds: boolean, actions: HomeActions) {
  return html`<p class="home-mode">
    ${finds ? t("Finding subtitles automatically") : t("Drawing the subtitle area yourself")}
    <span aria-hidden="true">·</span>
    <button type="button" class="link-button" @click=${actions.onChooseFinding}>
      ${finds ? t("Change") : t("Try automatic finding (Beta)")}
    </button>
  </p>`;
}

export function findingMenu(finds: boolean, actions: HomeActions) {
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

/** While translating with a slower reader: the offer to install a better one. */
export function upgradeLine(
  snapshot: UiSnapshot,
  actions: HomeActions,
  busyReason: string | typeof nothing,
) {
  const hint = snapshot.running
    ? upgradeHint(snapshot.settings.sourceLanguage, snapshot.readerSession)
    : undefined;
  return html`
    ${
      hint
        ? html`<p class="support-line">
            <button
              type="button"
              class="link-button"
              aria-describedby=${snapshot.busy !== "idle" ? busyReason : nothing}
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
  `;
}

/** What Windows shows, and what went wrong, with a way to act on it. */
export function supportLines(
  snapshot: UiSnapshot,
  presentation: HomePresentation,
  actions: HomeActions,
) {
  return html`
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
  `;
}

/** What the app has to tell the user, once there is nothing else to deal with. */
export function notices(
  snapshot: UiSnapshot,
  presentation: HomePresentation,
  actions: HomeActions,
) {
  const clear =
    presentation.action === "start" &&
    snapshot.busy === "idle" &&
    !pendingSettingsRecovery(snapshot) &&
    snapshot.settingsRead === "ready" &&
    localStorage.getItem(SETUP_DONE_KEY) === "true";
  if (!clear) return nothing;
  return html`
    <meowcal-usage
      surface="home"
      .othersDue=${!!dueTour(snapshot) || themeNoticeDue(snapshot)}
    ></meowcal-usage>
    ${
      showsThemeNotice(snapshot)
        ? html`<meowcal-theme-notice
            .appearance=${snapshot.settings.appearance}
            .onOutcome=${actions.onThemeNotice}
            .onClose=${actions.onHintAcknowledged}
          ></meowcal-theme-notice>`
        : nothing
    }
  `;
}
