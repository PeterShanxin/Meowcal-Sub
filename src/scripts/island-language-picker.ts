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
  const controls =
    face.querySelector<HTMLElementTagNameMap["meowcal-language-pair"]>("#island-pair")!;
  controls.island = true;

  // The plate clears when the replacement session commits or the old one is interrupted; a
  // rejected preflight leaves the old session and its current line in place.
  const choose = (next: LanguagePair) => {
    model.openPicker(performance.now());
    void model.choose(
      pairForSelection(next),
      (sessionId, pair) =>
        window.TauriBridge.invoke<Session>("change_translation_languages", { sessionId, ...pair }),
      commit,
      () => {
        if (model.view(performance.now()).kind === "picker") model.closePanel();
        render();
      },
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
  // A pending reader installation can change the catalog between sessions.
  const refresh = (event: Event) => {
    if (event.target instanceof Element && event.target.closest(".language-trigger"))
      void reloadLanguageCatalog().then(render);
  };
  controls.addEventListener("click", refresh);
  controls.addEventListener("keydown", refresh);
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!face.parentElement?.contains(event.target as Node)) controls.dismiss();
    },
    true,
  );
  window.addEventListener("blur", () => controls.dismiss());
  let placement = 0;
  const schedulePlacement = () => {
    if (placement) return;
    placement = requestAnimationFrame(() => {
      placement = 0;
      controls.reposition();
    });
  };
  new MutationObserver(schedulePlacement).observe(face.parentElement!, {
    attributes: true,
    attributeFilter: ["style"],
  });
  controls.onanimationend = () => controls.classList.remove("flash");

  return function paint(view: ReturnType<TranslationIsland["view"]>) {
    const kind = view.kind;
    const pairShown =
      kind === "started" ||
      kind === "controls" ||
      kind === "waiting" ||
      kind === "finding" ||
      kind === "noAreas" ||
      (view.kind === "slow" && !view.compact);
    controls.hidden = !pairShown;
    if (!pairShown) {
      controls.dismiss();
      controls.classList.remove("flash");
      return;
    }
    const pair = model.pair();
    if (!pair) return;
    controls.sources = sourceLanguages;
    controls.targets = languages;
    controls.source = pair.sourceLanguage;
    controls.target = pair.targetLanguage;
    controls.disabled = !languages.length;
    controls.blockedTarget = isSourceLanguage(pair.targetLanguage) ? "" : pair.sourceLanguage;
    controls.setAttribute(
      "aria-label",
      t("overlay.languagePair", {
        source: languageLabel(pair.sourceLanguage),
        target: languageLabel(pair.targetLanguage),
      }),
    );
    if (model.takeFlash() && !prefersReducedMotion()) controls.classList.add("flash");
    // The names move while the island glides, and an open list stays with its name.
    schedulePlacement();
  };
}
