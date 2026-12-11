import { t } from "../i18n";
import {
  canSwap,
  resolveLanguage,
  sourceLanguages,
  targetLanguages,
  languageLabel,
  loadLanguageCatalog,
  sameLanguage,
  pairForSelection,
  type LanguagePair,
} from "../ui/languages";
import { recognitionReady, installRecognitionLanguage } from "../ui/recognition";
import { prefersReducedMotion } from "./island-motion";
import type { Session, TranslationIsland } from "./translation-island";

type Side = keyof LanguagePair;
const swap = (pair: LanguagePair) => ({
  sourceLanguage: pair.targetLanguage,
  targetLanguage: pair.sourceLanguage,
});

function selected(pair: LanguagePair, side: Side, code: string): LanguagePair {
  const other = side === "sourceLanguage" ? "targetLanguage" : "sourceLanguage";
  return sameLanguage(code, pair[other]) ? swap(pair) : { ...pair, [side]: code };
}

export function setupLanguagePicker(
  face: HTMLElement,
  model: TranslationIsland,
  render: () => void,
  commit: (session: Session) => void,
) {
  const find = <T extends HTMLElement>(selector: string) => face.querySelector<T>(selector)!;
  const pairButton = find<HTMLButtonElement>("#island-pair");
  const picker = find("#island-picker");
  const swapButton = find<HTMLButtonElement>("#island-swap");
  const hint = find(".picker-pack-hint");
  const pack = find<HTMLSelectElement>("#island-pack-language");
  const install = find<HTMLButtonElement>("#island-install-pack");
  const result = hint.querySelector("small")!;
  let installing = false;
  const choices: { input: HTMLInputElement; text: HTMLElement; side: Side }[] = [];
  let available: Set<string> | undefined;
  let opening = 0;

  // The plate clears when the replacement session commits or the old one is interrupted; a
  // rejected preflight leaves the old session and its current line in place.
  const choose = (next: LanguagePair) => {
    void model.choose(
      pairForSelection(next),
      (sessionId, pair) =>
        window.TauriBridge.invoke<Session>("change_translation_languages", { sessionId, ...pair }),
      commit,
      render,
    );
  };

  function fillChoices() {
    if (choices.length) return;
    for (const [index, group] of picker
      .querySelectorAll<HTMLElement>('[role="radiogroup"]')
      .entries()) {
      group.onkeydown = (event) => {
        const current = event.target;
        if (!(current instanceof HTMLInputElement)) return;
        if (event.key === "Enter") {
          event.preventDefault();
          current.click();
          return;
        }
        const forward = event.key === "ArrowDown" || event.key === "ArrowRight";
        if (!forward && event.key !== "ArrowUp" && event.key !== "ArrowLeft") return;
        event.preventDefault();
        const enabled = [...group.querySelectorAll<HTMLInputElement>("input:enabled")];
        const next =
          (enabled.indexOf(current) + (forward ? 1 : -1) + enabled.length) % enabled.length;
        enabled[next]?.focus();
      };
      const side = index === 0 ? "sourceLanguage" : "targetLanguage";
      for (const value of index === 0 ? sourceLanguages : targetLanguages) {
        const label = document.createElement("label");
        const input = document.createElement("input");
        input.type = "radio";
        input.name = side;
        input.value = value;
        const text = document.createElement("span");
        const check = document.createElement("span");
        check.className = "picker-check";
        check.setAttribute("aria-hidden", "true");
        check.textContent = "✓";
        label.append(input, text, check);
        group.append(label);
        choices.push({ input, text, side });
        input.onchange = () => {
          const pair = model.pair();
          if (pair) choose(selected(pair, side, value));
        };
      }
    }
  }
  void loadLanguageCatalog().then(() => {
    fillChoices();
    render();
  });
  install.onclick = async () => {
    if (installing || !pack.value) return;
    const languageTag = pack.value;
    installing = true;
    result.textContent = t("Opening Windows language setup…");
    render();
    try {
      available = await installRecognitionLanguage(languageTag);
      result.textContent = recognitionReady(languageTag, "windows", available)
        ? ""
        : t("overlay.packStillMissing");
    } catch {
      result.textContent = t("overlay.packStillMissing");
    } finally {
      installing = false;
      render();
    }
  };
  swapButton.onclick = () => {
    const pair = model.pair();
    if (pair) choose(swap(pair));
  };
  pairButton.onclick = async () => {
    if (!choices.length) {
      await loadLanguageCatalog();
      fillChoices();
    }
    model.openPicker(performance.now());
    const current = ++opening;
    available = undefined;
    render();
    picker.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true });
    try {
      const packs = await window.TauriBridge.invoke<string[]>("get_ocr_languages");
      if (current === opening && Array.isArray(packs)) {
        available = new Set(packs);
        render();
      }
    } catch {
      // The native change still checks the exact recognizer before retiring capture.
    }
  };

  function close(restoreFocus: boolean) {
    if (picker.hidden) return;
    ++opening;
    model.closePanel();
    render();
    if (restoreFocus && !pairButton.hidden) pairButton.focus({ preventScroll: true });
  }
  find("#island-picker-close").onclick = () => close(true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !picker.hidden) {
      event.preventDefault();
      close(true);
    }
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!face.parentElement?.contains(event.target as Node)) close(false);
    },
    true,
  );
  window.addEventListener("blur", () => close(false));
  pairButton.onanimationend = () => pairButton.classList.remove("flash");

  return function paint(view: ReturnType<TranslationIsland["view"]>) {
    const kind = view.kind;
    pairButton.hidden = kind !== "controls" && kind !== "waiting";
    picker.hidden = kind !== "picker";
    pairButton.setAttribute("aria-expanded", String(!picker.hidden));
    if (pairButton.hidden) pairButton.classList.remove("flash");
    if (view.kind === "controls" || view.kind === "waiting") {
      const source = languageLabel(view.source),
        target = languageLabel(view.target);
      pairButton.firstElementChild!.textContent = source;
      pairButton.lastElementChild!.textContent = target;
      pairButton.setAttribute("aria-label", t("overlay.languagePair", { source, target }));
      if (model.takeFlash() && !prefersReducedMotion()) pairButton.classList.add("flash");
      return;
    }
    const pair = model.pair();
    if (view.kind !== "picker" || !pair) return;
    const ready = (sourceLanguage: string) =>
      !available || recognitionReady(sourceLanguage, view.ocrEngine, available);
    const missing = sourceLanguages.filter((value) => !ready(value));
    for (const { input, text, side } of choices) {
      input.checked = sameLanguage(input.value, pair[side]);
      const next = selected(pair, side, input.value);
      const supported =
        !!resolveLanguage(next.sourceLanguage)?.canRead &&
        !!resolveLanguage(next.targetLanguage)?.translation;
      input.disabled = !input.checked && (!supported || !ready(next.sourceLanguage));
      text.textContent = languageLabel(input.value);
      input.parentElement!.title = !supported
        ? t("Swapping requires a subtitle reader for the new source language.")
        : input.disabled
          ? t("overlay.packHint")
          : "";
    }
    hint.hidden = missing.length === 0;
    pack.disabled = install.disabled = installing;
    if (
      missing.map((value) => value).join(",") !==
      [...pack.options].map((option) => option.value).join(",")
    ) {
      const previous = pack.value;
      pack.replaceChildren(...missing.map((value) => new Option(languageLabel(value), value)));
      if (missing.some((value) => value === previous)) pack.value = previous;
    }
    const swappable = canSwap(pair.sourceLanguage, pair.targetLanguage);
    swapButton.disabled = !swappable || !ready(pair.targetLanguage);
    swapButton.title = !swappable
      ? t("Swapping requires a subtitle reader for the new source language.")
      : "";
  };
}
