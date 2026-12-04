import { t } from "../i18n";
import { languages, languageLabel, type LanguagePair } from "../ui/languages";
import { recognitionReady } from "../ui/recognition";
import type { AppSettings } from "../ui/contracts";
import type { Session, TranslationIsland } from "./translation-island";

type Side = keyof LanguagePair;
const swap = (pair: LanguagePair) => ({
  sourceLanguage: pair.targetLanguage,
  targetLanguage: pair.sourceLanguage,
});

function selected(pair: LanguagePair, side: Side, code: string): LanguagePair {
  const other = side === "sourceLanguage" ? "targetLanguage" : "sourceLanguage";
  return code === pair[other] ? swap(pair) : { ...pair, [side]: code };
}

export function setupLanguagePicker(
  face: HTMLElement,
  model: TranslationIsland,
  render: () => void,
  commit: (session: Session) => void,
  clearPlate: () => void,
) {
  const find = <T extends HTMLElement>(selector: string) => face.querySelector<T>(selector)!;
  const pairButton = find<HTMLButtonElement>("#island-pair");
  const picker = find("#island-picker");
  const swapButton = find<HTMLButtonElement>("#island-swap");
  const hint = find(".picker-pack-hint");
  const choices: { input: HTMLInputElement; text: HTMLElement; side: Side }[] = [];
  let available: { settings: AppSettings; packs: Set<string> } | undefined;
  let opening = 0;

  const choose = (next: LanguagePair) => {
    clearPlate();
    void model.choose(
      next,
      (sessionId, pair) =>
        window.TauriBridge.invoke<Session>("change_translation_languages", { sessionId, ...pair }),
      commit,
      render,
    );
  };

  for (const [index, group] of picker.querySelectorAll('[role="radiogroup"]').entries()) {
    const side = index === 0 ? "sourceLanguage" : "targetLanguage";
    for (const { value } of languages) {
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
  swapButton.onclick = () => {
    const pair = model.pair();
    if (pair) choose(swap(pair));
  };
  pairButton.onclick = async () => {
    model.openPicker(performance.now());
    const current = ++opening;
    available = undefined;
    render();
    picker.querySelector<HTMLInputElement>("input:checked")?.focus({ preventScroll: true });
    try {
      const [settings, packs] = await Promise.all([
        window.TauriBridge.invoke<AppSettings>("get_settings"),
        window.TauriBridge.invoke<string[]>("get_ocr_languages"),
      ]);
      if (current === opening && settings?.translation?.ocr && Array.isArray(packs)) {
        available = { settings, packs: new Set(packs) };
        render();
      }
    } catch {
      // The native change still checks the exact recognizer before retiring capture.
    }
  };

  function close(restoreFocus: boolean) {
    if (picker.hidden) return;
    ++opening;
    model.closePicker();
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
    pairButton.hidden = kind !== "controls";
    picker.hidden = kind !== "picker";
    pairButton.setAttribute("aria-expanded", String(!picker.hidden));
    if (pairButton.hidden) pairButton.classList.remove("flash");
    if (view.kind === "controls") {
      const source = languageLabel(view.source),
        target = languageLabel(view.target);
      pairButton.firstElementChild!.textContent = source;
      pairButton.lastElementChild!.textContent = target;
      pairButton.setAttribute("aria-label", t("overlay.languagePair", { source, target }));
      if (model.takeFlash() && !matchMedia("(prefers-reduced-motion: reduce)").matches)
        pairButton.classList.add("flash");
      return;
    }
    const pair = model.pair();
    if (picker.hidden || !pair) return;
    const ready = (sourceLanguage: string) =>
      !available || recognitionReady({ ...available.settings, sourceLanguage }, available.packs);
    let missing = false;
    for (const { input, text, side } of choices) {
      input.checked = input.value === pair[side];
      input.disabled = !input.checked && !ready(selected(pair, side, input.value).sourceLanguage);
      missing ||= input.disabled;
      text.textContent = languageLabel(input.value);
      input.parentElement!.title = input.disabled ? t("overlay.packHint") : "";
    }
    hint.hidden = !missing;
    swapButton.disabled = !ready(pair.targetLanguage);
  };
}
