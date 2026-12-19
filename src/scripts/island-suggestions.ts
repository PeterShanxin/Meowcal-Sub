// The island's answers to a suggestion about the subtitle areas, and its
// buttons for drawing a new one and for showing them all.
//
// A suggestion never acts by itself: it waits for a click, and it goes away
// when ignored.
import { t } from "../i18n/index";
import type { TranslationIsland } from "./translation-island";

type IslandView = ReturnType<TranslationIsland["view"]>;

interface Areas {
  draw(): void;
  edit(edit: Record<string, unknown>): Promise<unknown>;
  highlight(ids: number[] | null): void;
  count(): number;
  /** Show every area's frame, or only the main one again. */
  toggleAll(): void;
}

const ADD_FACES = ["controls", "waiting", "finding", "noAreas"];

export function setupAreaActions(
  face: HTMLElement,
  model: TranslationIsland,
  areas: Areas,
  render: () => void,
): (view: IslandView) => void {
  const find = (selector: string) => face.querySelector<HTMLButtonElement>(selector)!;
  const add = find("#island-add-area");
  const all = find("#island-areas");
  const yes = find("#island-suggest-yes");
  const no = find("#island-suggest-no");
  const current = () => {
    const view = model.view(performance.now());
    return view.kind === "suggestion" ? view.suggestion : null;
  };
  function answer(accept: boolean) {
    const suggestion = current();
    if (!suggestion) return;
    model.dismissSuggestion();
    areas.highlight(null);
    if (accept)
      void areas
        .edit(
          suggestion.kind === "quietArea"
            ? { kind: "remove", id: suggestion.id }
            : { kind: "ignoreSpot", region: suggestion.region },
        )
        .catch(console.warn);
    render();
  }
  add.onclick = () => areas.draw();
  all.onclick = () => areas.toggleAll();
  yes.onclick = () => answer(true);
  no.onclick = () => answer(false);
  // Pointing at the answer shows which area it is about.
  const pointAt = (on: boolean) => () => {
    const suggestion = current();
    areas.highlight(on && suggestion?.kind === "quietArea" ? [suggestion.id] : null);
  };
  yes.addEventListener("pointerenter", pointAt(true));
  yes.addEventListener("pointerleave", pointAt(false));

  return (view) => {
    const suggesting = view.kind === "suggestion";
    add.hidden = !ADD_FACES.includes(view.kind);
    // With one area there is nothing more to show than its own frame.
    all.hidden = add.hidden || areas.count() < 2;
    yes.hidden = no.hidden = !suggesting;
    if (suggesting) yes.textContent = t(`overlay.suggest.${view.suggestion.kind}.yes`);
  };
}
