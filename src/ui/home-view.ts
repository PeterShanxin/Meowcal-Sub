import { t } from "../i18n";
import { html, nothing, type TemplateResult } from "lit";
import type { HomePresentation, UiSnapshot } from "./contracts";
import { icon } from "./icons";
import { isSessionLocked } from "./home-state";
import { applyLanguageSelection, languages } from "./languages";
import "./language-pair-picker";
import type { LanguageSide } from "./language-search";
import { recognitionReady } from "./recognition";

interface HomeActions {
  onLanguage(side: LanguageSide, value: string): void;
  onSwap(): void;
  onPrimary(): void;
  onStartSaved(): void;
  onReport(): void;
  onStopAndRepair(): void;
}

export function renderHome(
  snapshot: UiSnapshot,
  presentation: HomePresentation,
  actions: HomeActions,
): TemplateResult {
  const selecting = snapshot.busy === "selecting";
  const busy = presentation.actionIcon === "spinner";
  const locked = snapshot.settingsRead !== "ready" || (!selecting && isSessionLocked(snapshot));
  const hasSavedArea = presentation.action === "start" && snapshot.region !== null;
  const shortcuts = snapshot.shortcuts?.active ? snapshot.shortcuts.config : null;
  const primaryShortcut =
    presentation.action === "start" && !selecting
      ? shortcuts?.selectArea
      : presentation.action === "stop"
        ? shortcuts?.startSaved
        : undefined;

  const { settings, ocrLanguages } = snapshot;
  const ready = (value: string) =>
    recognitionReady(value, settings.translation.ocr.engine, ocrLanguages);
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
            .sources=${languages.filter(({ value }) => ready(value))}
            .targets=${languages}
            .blockedTarget=${ready(collision.sourceLanguage) ? "" : settings.sourceLanguage}
            .onSwap=${actions.onSwap}
            .source=${snapshot.settings.sourceLanguage}
            .target=${snapshot.settings.targetLanguage}
            ?disabled=${locked || !languages.length}
            .onPick=${actions.onLanguage}
          ></meowcal-language-pair>
        </section>
        <div class=${hasSavedArea ? "home-actions has-saved-area" : "home-actions"}>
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
          ${hasSavedArea ? html`<button class="primary-button home-saved-action" type="button" @click=${actions.onStartSaved} aria-keyshortcuts=${shortcuts?.startSaved.replace("Ctrl+", "Control+") ?? nothing} ?disabled=${presentation.actionDisabled || snapshot.settingsRead !== "ready"}>${icon("play")}<span>${t("Start with saved area")}</span>${shortcuts ? html`<kbd class="home-shortcut" aria-hidden="true">${shortcuts.startSaved}</kbd>` : nothing}</button>` : nothing}
        </div>
        ${
          presentation.supportLine || presentation.supportCode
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
      </div>
    </main>
  `;
}
