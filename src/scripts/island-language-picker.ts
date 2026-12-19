import "../ui/language-pair-picker";
import { t } from "../i18n";
import {
  isSourceLanguage,
  languages,
  languageLabel,
  loadLanguageCatalog,
  sameLanguage,
  reloadLanguageCatalog,
  pairForSelection,
  sourceLanguages,
  type LanguagePair,
} from "../ui/languages";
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
  const controls = picker.querySelector("meowcal-language-pair")!;
  controls.island = true;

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

  controls.onPick = (side, value) => {
    const pair = model.pair();
    if (pair)
      choose(selected(pair, side === "source" ? "sourceLanguage" : "targetLanguage", value));
  };
  void loadLanguageCatalog().then(render);
  controls.onSwap = () => {
    const pair = model.pair();
    if (pair) choose(swap(pair));
  };
  pairButton.onclick = async () => {
    await reloadLanguageCatalog();
    model.openPicker(performance.now());
    render();
    await controls.updateComplete;
    controls.querySelector<HTMLButtonElement>(".language-source")?.focus({ preventScroll: true });
  };

  function close(restoreFocus: boolean) {
    if (picker.hidden) return;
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
    const pairShown =
      kind === "controls" || kind === "waiting" || (view.kind === "slow" && !view.compact);
    pairButton.hidden = !pairShown;
    if (!picker.hidden && kind !== "picker") controls.dismiss();
    picker.hidden = kind !== "picker";
    pairButton.setAttribute("aria-expanded", String(!picker.hidden));
    if (pairButton.hidden) pairButton.classList.remove("flash");
    if (pairShown && "source" in view) {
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
    controls.sources = sourceLanguages;
    controls.targets = languages;
    controls.source = pair.sourceLanguage;
    controls.target = pair.targetLanguage;
    controls.disabled = !languages.length;
    controls.blockedTarget = isSourceLanguage(pair.targetLanguage) ? "" : pair.sourceLanguage;
  };
}
