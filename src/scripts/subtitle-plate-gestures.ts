// Pointer and keyboard handling for one subtitle plate: drag to move it, drop
// it on another plate to merge, and the reset, split and merge buttons.
import type { CaptureRegion } from "../ui/contracts";
import { dropTarget, keepPins, nearestPlate, type Area, type AreasSnapshot } from "./area-layout";
import type { Settled } from "./plate-placement";
import type { Options } from "./subtitle-plate";
import { KEY_STEPS, type PlateView } from "./subtitle-plate-view";
import type { Point } from "./subtitle-pin";

export type PlateEdit =
  | { kind: "pin"; plate: number; x: number; y: number }
  | { kind: "unpin"; plate: number }
  | { kind: "merge"; from: number; into: number }
  | { kind: "split"; plate: number };
export type Plate = PlateView & {
  id: number;
  areas: Area[];
  gesture: { id: number; start: Point; origin: Point; moved: boolean } | null;
  draft: Point | null;
  placed: CaptureRegion | null;
  settled?: Settled;
  resetFrom: CaptureRegion | null;
  glideTimer: number;
  grace: number;
  keyTimer: number;
  target: number | null;
};
export function preparePlateSnapshot(
  next: AreasSnapshot,
  current: AreasSnapshot,
  plates: Map<number, Plate>,
  text: Map<number, string>,
  redrawn?: number,
) {
  // A confirmed redraw starts a new line and placement, even for overlapping boxes.
  if (redrawn !== undefined) {
    text.delete(redrawn);
    const area = next.areas.find((area) => area.id === redrawn);
    const plate = area && plates.get(area.plate);
    if (plate) plate.settled = undefined;
  }
  return keepPins(next, current, (id) => !!plates.get(id)?.keyTimer);
}

export interface PlateGestures {
  options: Options;
  active(): boolean;
  render(): void;
  send(edit: PlateEdit): Promise<unknown>;
  /** Show which plate `plate` would merge into, or none. */
  mark(plate: Plate, target: number | null): void;
  reset(plate: Plate, byButton: boolean): void;
  pin(plate: Plate, point: Point): void;
  endGlide(plate: Plate): void;
  shownRects(except?: number): Array<{ plate: number; rect: CaptureRegion }>;
  savePin(plate: Plate): void;
  hideTip(): void;
}

/** Say above a plate in the hand what letting go will do. */
function hint(root: HTMLElement, text: string) {
  const host = root.parentElement;
  if (!host) return;
  let line = host.querySelector<HTMLElement>(".plate-hint");
  if (!line) {
    line = document.createElement("p");
    line.className = "plate-hint";
    line.setAttribute("role", "status");
    host.append(line);
  }
  line.textContent = text;
  line.hidden = !text;
  const rect = root.getBoundingClientRect();
  line.style.left = `${rect.left + rect.width / 2}px`;
  line.style.top = `${Math.max(rect.top, 36)}px`;
}

export function wirePlate(plate: Plate, ctx: PlateGestures) {
  // The pointer is taken on the card; the place it moves is the root's.
  const { root, card } = plate;
  const onTool = (event: Event) => plate.tools.contains(event.target as Node);
  card.addEventListener("pointerdown", (event) => {
    if (!ctx.active() || !plate.placed || plate.gesture || event.button !== 0 || onTool(event))
      return;
    const rect = root.getBoundingClientRect();
    ctx.endGlide(plate);
    plate.gesture = {
      id: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      origin: { x: rect.left, y: rect.top },
      moved: false,
    };
    card.setPointerCapture(event.pointerId);
    ctx.options.interact();
  });
  card.addEventListener("pointermove", (event) => {
    const gesture = plate.gesture;
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.start.x,
      dy = event.clientY - gesture.start.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    if (!gesture.moved) {
      ctx.hideTip();
    }
    gesture.moved = true;
    root.toggleAttribute("data-moving", true);
    const others = ctx.shownRects(plate.id);
    const target = dropTarget({ x: event.clientX, y: event.clientY }, plate.id, others);
    const onto = others.find((other) => other.plate === target)?.rect;
    // Over another plate, sit on top of it: that is how the two will be joined.
    plate.draft = onto
      ? { x: onto.x, y: onto.y - root.getBoundingClientRect().height }
      : { x: gesture.origin.x + dx, y: gesture.origin.y + dy };
    ctx.mark(plate, target);
    ctx.render();
    const label = ctx.options.label;
    hint(
      root,
      target !== null
        ? label("overlay.dropMerge")
        : others.length
          ? label("overlay.dropApart")
          : "",
    );
  });
  const finish = (event: PointerEvent) => {
    const gesture = plate.gesture;
    if (!gesture || gesture.id !== event.pointerId) return;
    const target = plate.target;
    if (event.type === "pointerup" && gesture.moved) {
      if (target !== null) void ctx.send({ kind: "merge", from: plate.id, into: target });
      else if (plate.placed) {
        ctx.pin(plate, { x: plate.placed.x, y: plate.placed.y });
        void ctx.send({ kind: "pin", plate: plate.id, x: plate.placed.x, y: plate.placed.y });
      }
    }
    plate.gesture = null;
    plate.draft = null;
    if (card.hasPointerCapture(event.pointerId)) card.releasePointerCapture(event.pointerId);
    root.removeAttribute("data-moving");
    hint(root, "");
    ctx.mark(plate, null);
    ctx.options.highlight(null);
    ctx.render();
  };
  card.addEventListener("pointerup", finish);
  card.addEventListener("pointercancel", finish);
  card.addEventListener("lostpointercapture", finish);
  card.addEventListener("dblclick", (event) => {
    if (!onTool(event)) ctx.reset(plate, false);
  });
  card.addEventListener("pointerenter", () => {
    if (!plate.gesture) ctx.options.highlight(plate.areas.map((area) => area.id));
  });
  card.addEventListener("pointerleave", () => {
    if (!plate.gesture) ctx.options.highlight(null);
  });
  root.addEventListener("focus", ctx.options.interact);
  plate.tools.addEventListener("focusin", ctx.options.interact);
  plate.reset.addEventListener("click", () => ctx.reset(plate, true));
  plate.split.addEventListener("click", () => void ctx.send({ kind: "split", plate: plate.id }));
  // The merge button shows where the lines would go before the click.
  const preview = (on: boolean) => () =>
    ctx.mark(
      plate,
      on
        ? nearestPlate(plate.id, [
            { plate: plate.id, rect: plate.placed! },
            ...ctx.shownRects(plate.id),
          ])
        : null,
    );
  for (const [type, on] of [
    ["pointerenter", true],
    ["focus", true],
    ["pointerleave", false],
    ["blur", false],
  ] as const)
    plate.merge.addEventListener(type, () => {
      if (plate.placed && !plate.gesture) preview(on)();
    });
  plate.merge.addEventListener("click", () => {
    const into = plate.placed
      ? nearestPlate(plate.id, [
          { plate: plate.id, rect: plate.placed },
          ...ctx.shownRects(plate.id),
        ])
      : null;
    ctx.mark(plate, null);
    if (into !== null) void ctx.send({ kind: "merge", from: plate.id, into });
  });
  // Arrow keys move the plate by the same clamp and placement rules as a drag;
  // Shift takes larger steps. The place is saved once the keys go quiet.
  root.addEventListener("keydown", (event) => {
    const step = KEY_STEPS[event.key];
    if (!step || event.target !== root || !ctx.active() || !plate.placed || plate.gesture) return;
    event.preventDefault();
    const distance = event.shiftKey ? 40 : 8;
    ctx.endGlide(plate);
    ctx.hideTip();
    ctx.pin(plate, {
      x: plate.placed.x + step.x * distance,
      y: plate.placed.y + step.y * distance,
    });
    ctx.options.interact();
    ctx.render();
    if (plate.placed) ctx.pin(plate, { x: plate.placed.x, y: plate.placed.y });
    clearTimeout(plate.keyTimer);
    plate.keyTimer = window.setTimeout(() => ctx.savePin(plate), 400);
  });
  new ResizeObserver(ctx.render).observe(root);
}
