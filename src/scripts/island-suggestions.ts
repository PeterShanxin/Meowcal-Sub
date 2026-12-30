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
  /** Mark a place that the area could move to, or none. */
  propose(region: CaptureRegion | null, id?: number): void;
  count(): number;
  /** Show every area's frame, or only the main one again. */
  toggleAll(): void;
}

const ADD_FACES = ["started", "controls", "waiting", "finding", "noAreas"];

export function suggestionMessage({
  suggestion,
  redrawId,
}: Extract<IslandView, { kind: "suggestion" }>) {
  if (suggestion.kind === "movedArea")
    return t(suggestion.read ? "overlay.suggest.movedArea" : "overlay.suggest.missedArea");
  return t(
    redrawId === undefined ? `overlay.suggest.${suggestion.kind}` : "overlay.redrawQuestion",
  );
}

/** The area a shown suggestion is about. The island sits beside it, so the
 * question is never read as one about the main area. */
export function suggestedArea(model: TranslationIsland, areas: Areas) {
  const view = model.view(performance.now());
  if (view.kind !== "suggestion") return undefined;
  return view.suggestion.kind === "repeatedDelete" ? undefined : areas.region(view.suggestion.id);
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
    if (view.kind === "suggestion" && view.redrawId !== undefined) areas.draw(view.redrawId);
  };
  const all = find("#island-areas");
  const yes = find("#island-suggest-yes");
  const no = find("#island-suggest-no");
  // The answer that takes the area to its new place sits at that place.
  const use = document.querySelector<HTMLButtonElement>("#area-proposal button")!;
  const current = () => {
    const view = model.view(performance.now());
    return view.kind === "suggestion" ? view.suggestion : null;
  };
  function answer(accept: boolean) {
    const suggestion = current();
    if (!suggestion) return;
    model.dismissSuggestion();
    areas.highlight(null);
    const { kind } = suggestion;
    // A place that is turned down is not offered again.
    if (accept || kind === "movedArea")
      void areas
        .edit(
          kind === "quietArea"
            ? { kind: "remove", id: suggestion.id }
            : kind === "movedArea" && accept
              ? { kind: "redraw", id: suggestion.id, region: suggestion.region }
              : { kind: "ignoreSpot", region: suggestion.region },
        )
        .catch(console.warn);
    render();
  }
  add.onclick = () => areas.draw();
  all.onclick = () => areas.toggleAll();
  use.onclick = yes.onclick = () => answer(true);
  no.onclick = () => answer(false);
  // The area a question is about stays marked while the question shows.
  let marked = false;

  return (view) => {
    const suggesting = view.kind === "suggestion";
    const about = suggesting && view.suggestion.kind === "quietArea" ? view.suggestion.id : null;
    if (about !== null) areas.highlight([about]);
    else if (marked) areas.highlight(null);
    marked = about !== null;
    const moved = suggesting && view.suggestion.kind === "movedArea" ? view.suggestion : null;
    if (moved) use.textContent = t("overlay.suggest.movedArea.yes");
    areas.propose(moved && moved.region, moved?.id);
    add.hidden = !ADD_FACES.includes(view.kind);
    // With one area there is nothing more to show than its own frame.
    all.hidden = add.hidden || areas.count() < 2;
    redraw.hidden = !suggesting || view.redrawId === undefined;
    if (!redraw.hidden) redraw.textContent = t("overlay.redraw");
    no.hidden = !suggesting;
    yes.hidden = !suggesting || !!moved;
    if (suggesting) yes.textContent = t(`overlay.suggest.${view.suggestion.kind}.yes`);
  };
}
