import { decorateInlineIcon } from "../ui/inline-icons";
// The frames around a session's subtitle areas: one per area, each of which
// the user can move, resize or remove, plus the layer for drawing a new one.
//
// The frames of the areas the user drew, the main one included, show when the
// pointer comes near. Areas Meowcal found stay out of the picture until the
// user asks for all of them, or points at the plate one belongs to.
//
// The backend's snapshot is the truth. A drag previews locally and then sends
// one edit; when the edit fails the frames return to the last snapshot.
import type { CaptureRegion } from "../ui/contracts";
import { MIN_AREA, besidePlace, bigEnough, drawnRegion, type Area } from "./area-layout";

type Point = { x: number; y: number };
type AreaEdit =
  | { kind: "add"; region: CaptureRegion }
  | { kind: "adjust"; id: number; region: CaptureRegion }
  | { kind: "redraw"; id: number; region: CaptureRegion }
  | { kind: "remove"; id: number };
interface Options {
  root: HTMLElement;
  drawLayer: HTMLElement;
  canAdjust(): boolean;
  /** The pointer is about to be used here; stop passing clicks through. */
  interact(): void;
  /** A frame moved, in a preview or for good. */
  moved(): void;
  edit(edit: AreaEdit): Promise<unknown>;
  /** Read the areas again after an edit that failed. */
  reload(): Promise<void>;
  label(key: string): string;
}
type Gesture = {
  id: number;
  handle: string | null;
  start: Point;
  from: CaptureRegion;
};

const HANDLES = ["nw", "n", "ne", "w", "e", "sw", "s", "se"];
/** Width of the inner band that moves a frame, in CSS pixels. */
const MOVE_BAND = 5;
/** How near the pointer must come for a frame to show its controls. */
const NEAR = 40;

const within = (rect: DOMRect | CaptureRegion, point: Point, pad = 0) => {
  const x = "left" in rect ? rect.left : rect.x;
  const y = "top" in rect ? rect.top : rect.y;
  return (
    point.x >= x - pad &&
    point.x <= x + rect.width + pad &&
    point.y >= y - pad &&
    point.y <= y + rect.height + pad
  );
};

const position = (element: HTMLElement, region: CaptureRegion) =>
  void Object.assign(element.style, {
    left: `${region.x}px`,
    top: `${region.y}px`,
    width: `${region.width}px`,
    height: `${region.height}px`,
  });

export function setupCaptureFrames(options: Options) {
  const { root, drawLayer } = options;
  const geometry = () => (window as never as { RegionGeometry: RegionGeometry }).RegionGeometry;
  const contain = (region: CaptureRegion) =>
    (window as never as { SelectorGeometry: SelectorGeometry }).SelectorGeometry.containRegion(
      region,
      { x: 0, y: 0, width: innerWidth, height: innerHeight },
    );
  const frames = new Map<number, HTMLElement>();
  let areas: Area[] = [];
  let main: number | undefined;
  let all = false;
  const shown = (id: number) => {
    const frame = frames.get(id);
    return (
      all ||
      id === main ||
      frame?.dataset.origin === "drawn" ||
      !!frame?.hasAttribute("data-linked")
    );
  };
  let gesture: Gesture | null = null;
  let preview: CaptureRegion | null = null;
  let drawStart: Point | null = null;
  let redrawId: number | undefined;
  const drawBox = drawLayer.querySelector<HTMLElement>(".area-draw-box")!;

  const proposal = document.getElementById("area-proposal")!;

  function place(frame: HTMLElement, region: CaptureRegion) {
    position(frame, region);
    // Near the top edge the remove button has no room above the frame.
    frame.toggleAttribute("data-tools-inside", region.y < 34);
  }

  function build(area: Area) {
    const frame = document.createElement("div");
    frame.className = "capture-frame";
    frame.dataset.area = String(area.id);
    for (const position of HANDLES) {
      const handle = document.createElement("div");
      handle.className = "resize-handle";
      handle.dataset.position = position;
      frame.append(handle);
    }
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "frame-remove";
    remove.innerHTML =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg>';
    decorateInlineIcon(remove.querySelector("svg")!, "close");
    remove.addEventListener("click", () => {
      if (!options.canAdjust()) return;
      void send({ kind: "remove", id: area.id });
    });
    remove.addEventListener("focus", options.interact);
    frame.append(remove);
    frame.addEventListener("mousedown", (event) => begin(event, area.id));
    root.append(frame);
    return frame;
  }

  function relabel() {
    for (const frame of frames.values()) {
      const remove = frame.querySelector<HTMLElement>(".frame-remove")!;
      // No tooltip: it would open over the area and be read as its subtitle.
      remove.setAttribute("aria-label", options.label("overlay.removeArea"));
    }
    drawLayer.querySelector(".area-draw-hint")!.textContent = options.label("overlay.drawHint");
  }

  function sync(next: Area[], mainId?: number) {
    areas = next;
    main = mainId;
    for (const [id, frame] of frames) {
      if (!next.some((area) => area.id === id)) {
        frame.remove();
        frames.delete(id);
      }
    }
    for (const area of next) {
      let frame = frames.get(area.id);
      if (!frame) {
        frame = build(area);
        frames.set(area.id, frame);
        // A frame that appears on its own draws the eye once, then settles.
        frame.classList.add("arriving");
        frame.addEventListener("animationend", () => frame!.classList.remove("arriving"), {
          once: true,
        });
      }
      frame.dataset.origin = area.origin;
      frame.toggleAttribute("data-main", area.id === main);
      if (gesture?.id !== area.id) place(frame, area);
    }
    if (gesture && !frames.has(gesture.id)) end(false);
    relabel();
    options.moved();
  }

  function showAll(on: boolean) {
    all = on;
    root.toggleAttribute("data-all", on);
    document.getElementById("island-areas")?.setAttribute("aria-pressed", String(on));
  }
  // Showing every area ends when the controls fade.
  new MutationObserver(() => {
    if (all && root.classList.contains("faded")) showAll(false);
  }).observe(root, { attributes: true, attributeFilter: ["class"] });

  function region(id: number): CaptureRegion | undefined {
    if (gesture?.id === id && preview) return preview;
    return areas.find((area) => area.id === id);
  }

  async function send(edit: AreaEdit) {
    try {
      await options.edit(edit);
    } catch (reason) {
      console.warn("Could not change the subtitle area", reason);
      await options.reload().catch(console.warn);
    }
  }

  function onBand(frame: HTMLElement, point: Point) {
    const outer = frame.getBoundingClientRect();
    const inner = new DOMRect(
      outer.left + MOVE_BAND,
      outer.top + MOVE_BAND,
      outer.width - 2 * MOVE_BAND,
      outer.height - 2 * MOVE_BAND,
    );
    return within(outer, point) && !within(inner, point);
  }

  function begin(event: MouseEvent, id: number) {
    const frame = frames.get(id);
    const from = areas.find((area) => area.id === id);
    const target = event.target as HTMLElement;
    if (!frame || !from || gesture || event.button !== 0 || !options.canAdjust() || !shown(id))
      return;
    if (target.closest(".frame-remove")) return;
    const handle = target.classList.contains("resize-handle")
      ? (target.dataset.position ?? null)
      : null;
    // Between two click-through polls the window can still take a click inside
    // the area; that belongs to the video, so only the edge band moves it.
    if (!handle && !onBand(frame, { x: event.clientX, y: event.clientY })) return;
    event.preventDefault();
    const { x, y, width, height } = from;
    gesture = {
      id,
      handle,
      start: { x: event.clientX, y: event.clientY },
      from: { x, y, width, height },
    };
    root.classList.add("dragging");
    document.body.style.cursor = handle ? getComputedStyle(target).cursor : "move";
    options.interact();
  }

  function move(event: MouseEvent) {
    if (drawStart) {
      const box = drawnRegion(drawStart, { x: event.clientX, y: event.clientY }, viewport());
      drawBox.hidden = false;
      place(drawBox, box);
      drawBox.toggleAttribute("data-small", !bigEnough(box));
      return;
    }
    if (!gesture) return;
    const dx = event.clientX - gesture.start.x;
    const dy = event.clientY - gesture.start.y;
    preview = contain(
      gesture.handle
        ? geometry().resizeRegion(gesture.from, gesture.handle, dx, dy, MIN_AREA.width)
        : geometry().moveRegion(gesture.from, dx, dy),
    );
    const frame = frames.get(gesture.id);
    if (frame) place(frame, preview);
    options.moved();
  }

  function end(commit: boolean) {
    if (!gesture) return;
    const { id, from } = gesture;
    const next = preview;
    gesture = null;
    preview = null;
    root.classList.remove("dragging");
    document.body.style.cursor = "";
    const changed =
      next &&
      (next.x !== from.x ||
        next.y !== from.y ||
        next.width !== from.width ||
        next.height !== from.height);
    if (commit && changed) {
      // Hold the new place until the snapshot confirms it.
      const area = areas.find((candidate) => candidate.id === id);
      if (area) Object.assign(area, next);
      void send({ kind: "adjust", id, region: next });
    } else {
      const frame = frames.get(id);
      const area = areas.find((candidate) => candidate.id === id);
      if (frame && area) place(frame, area);
    }
    options.moved();
  }

  const viewport = () => ({ width: innerWidth, height: innerHeight });

  function stopDrawing() {
    drawStart = null;
    redrawId = undefined;
    drawBox.hidden = true;
    drawLayer.hidden = true;
    options.moved();
  }

  drawLayer.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return stopDrawing();
    event.preventDefault();
    drawStart = { x: event.clientX, y: event.clientY };
  });
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", (event) => {
    if (drawStart) {
      const box = drawnRegion(drawStart, { x: event.clientX, y: event.clientY }, viewport());
      const id = redrawId;
      stopDrawing();
      if (bigEnough(box))
        void send(
          id === undefined ? { kind: "add", region: box } : { kind: "redraw", id, region: box },
        );
      return;
    }
    end(true);
  });
  window.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    if (!drawLayer.hidden || gesture) event.preventDefault();
    if (!drawLayer.hidden) stopDrawing();
    else end(false);
  });
  drawLayer.addEventListener("contextmenu", (event) => {
    event.preventDefault();
    stopDrawing();
  });

  return {
    sync,
    region,
    relabel,
    /** A drag, a resize or a drawing owns the pointer until it ends. */
    busy: () => !!gesture || !drawLayer.hidden,
    drawing: () => !drawLayer.hidden,
    draw(id?: number) {
      if (!options.canAdjust()) return;
      redrawId = id;
      drawLayer.hidden = false;
      drawBox.hidden = true;
      options.interact();
      options.moved();
    },
    cancel() {
      stopDrawing();
      end(false);
    },
    /** Mark the frames a plate or a suggestion is about. */
    highlight(ids: Iterable<number> | null) {
      const marked = new Set(ids ?? []);
      for (const [id, frame] of frames) frame.toggleAttribute("data-linked", marked.has(id));
      root.toggleAttribute("data-linking", marked.size > 0);
    },
    /** Mark a place that the area `id` could move to, or none. The area keeps
     * its frame meanwhile, so that the two are told apart. */
    propose(place: CaptureRegion | null, id?: number) {
      proposal.hidden = !place || !drawLayer.hidden;
      for (const [own, frame] of frames)
        frame.toggleAttribute("data-asked", !proposal.hidden && own === id);
      const used = id === undefined ? undefined : region(id);
      if (proposal.hidden || !place || !used) return;
      position(proposal, place);
      const button = proposal.querySelector("button")!;
      const { offsetWidth: width, offsetHeight: height } = button;
      const spot = besidePlace(place, { width, height }, used, viewport());
      button.style.left = `${spot.x - place.x}px`;
      button.style.top = `${spot.y - place.y}px`;
    },
    /** Show every area's frame, to change them, or only the main one again. */
    showAll,
    all: () => all,
    /** Show the controls of the frames the pointer is near. Returns whether it is near any. */
    near(point: Point) {
      let any = false;
      for (const [id, frame] of frames) {
        const area = region(id);
        const near = !!area && shown(id) && within(area, point, NEAR);
        frame.toggleAttribute("data-near", near);
        any ||= near;
      }
      return any;
    },
    /** Whether the pointer is on a part of a frame that takes clicks. */
    takesPointer(point: Point) {
      if (!drawLayer.hidden) return true;
      if (!options.canAdjust()) return false;
      for (const [id, frame] of frames) {
        if (!shown(id)) continue;
        if (onBand(frame, point)) return true;
        const controls = frame.querySelectorAll<HTMLElement>(".resize-handle, .frame-remove");
        for (const control of controls) {
          const rect = control.getBoundingClientRect();
          if (rect.width && within(rect, point)) return true;
        }
      }
      return false;
    },
  };
}

type RegionGeometry = {
  moveRegion(region: CaptureRegion, dx: number, dy: number): CaptureRegion;
  resizeRegion(
    region: CaptureRegion,
    handle: string,
    dx: number,
    dy: number,
    minimum: number,
  ): CaptureRegion;
};
type SelectorGeometry = {
  containRegion(region: CaptureRegion, bounds: CaptureRegion): CaptureRegion;
};
