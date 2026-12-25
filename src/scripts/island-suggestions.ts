// The island's answers to a suggestion about the subtitle areas, and its
// buttons for drawing a new one and for showing them all.
//
// A suggestion never acts by itself: it waits for a click, and it goes away
// when ignored.
import { t } from "../i18n/index";
import type { CaptureRegion } from "../ui/contracts";
import type { TranslationIsland } from "./translation-island";

type IslandView = ReturnType<TranslationIsland["view"]>;

interface Areas {
  draw(id?: number): void;
  /** Where an area is now, if it still exists. */
  region(id: number): CaptureRegion | undefined;
  edit(edit: Record<string, unknown>): Promise<unknown>;
  highlight(ids: number[] | null): void;
  count(): number;
  /** Show every area's frame, or only the main one again. */
  toggleAll(): void;
}

const ADD_FACES = ["controls", "waiting", "finding", "noAreas"];

export function areaMessage(view: Extract<IslandView, { kind: "waiting" | "suggestion" }>) {
  if (view.kind === "waiting")
    return t(view.redrawId === undefined ? "overlay.waiting" : "overlay.moved");
  return t(
    view.redrawId === undefined
      ? `overlay.suggest.${view.suggestion.kind}`
      : "overlay.redrawQuestion",
  );
}

/** The area a shown suggestion is about. The island sits beside it, so the
 * question is never read as one about the main area. */
export function suggestedArea(model: TranslationIsland, areas: Areas) {
  const view = model.view(performance.now());
  return view.kind === "suggestion" && view.suggestion.kind === "quietArea"
    ? areas.region(view.suggestion.id)
    : undefined;
}

export function setupAreaActions(
  face: HTMLElement,
  model: TranslationIsland,
  areas: Areas,
  render: () => void,
): (view: IslandView) => void {
  const find = (selector: string) => face.querySelector<HTMLButtonElement>(selector)!;
  const add = find("#island-add-area");
  const redraw = find("#island-redraw");
  redraw.onclick = () => {
    const view = model.view(performance.now());
    if ("redrawId" in view && view.redrawId !== undefined) areas.draw(view.redrawId);
  };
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
  // The area a question is about stays marked while the question shows.
  let marked = false;

  return (view) => {
    const suggesting = view.kind === "suggestion";
    const about = suggesting && view.suggestion.kind === "quietArea" ? view.suggestion.id : null;
    if (about !== null) areas.highlight([about]);
    else if (marked) areas.highlight(null);
    marked = about !== null;
    add.hidden = !ADD_FACES.includes(view.kind);
    // With one area there is nothing more to show than its own frame.
    all.hidden = add.hidden || areas.count() < 2;
    redraw.hidden = !("redrawId" in view) || view.redrawId === undefined;
    face.toggleAttribute("data-redraw", !redraw.hidden);
    if (!redraw.hidden) {
      const label = t("overlay.redraw");
      if (redraw.textContent !== label) redraw.textContent = label;
    }
    no.hidden = !suggesting;
    yes.hidden = !suggesting || (!redraw.hidden && areas.count() === 1);
    if (suggesting) yes.textContent = t(`overlay.suggest.${view.suggestion.kind}.yes`);
  };
}
