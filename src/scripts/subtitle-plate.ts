// The plates that show translations. Each subtitle area has its own plate
// until the user merges two; a merged plate stacks its areas' lines.
//
// Which area is on which plate, and where the user put a plate, come from the
// backend's snapshot. This module draws the plates and turns drags, buttons
// and keys into edits of that snapshot.
import type { CaptureMonitor, CaptureRegion } from "../ui/contracts";
import { homeArea, plateGroups, sameRect, withPin } from "./area-layout";
import type { AreasSnapshot, InitialPosition } from "./area-layout";
import { placePlate } from "./plate-placement";
import {
  preparePlateSnapshot,
  wirePlate,
  type Plate,
  type PlateEdit,
  type PlateGestures,
} from "./subtitle-plate-gestures";
import { buildPlate, loadTipState, plateTakes, saveTipState } from "./subtitle-plate-view";
import {
  afterReset,
  outsideCapture,
  resetCrossesRegion,
  resetTipPlacement,
  type Point,
} from "./subtitle-pin";
type PlateSettings = { captureExcluded: boolean; monitor?: CaptureMonitor };
/** A plate this close to the top of the screen shows its buttons below it. */
const TOOLS_ROOM = 40;
export interface Options {
  host: HTMLElement;
  tip: HTMLElement;
  /** Where an area is now, including a move that is still being dragged. */
  region(id: number): CaptureRegion | undefined;
  initialPosition(): InitialPosition;
  gap: number;
  styleLine(line: HTMLElement): void;
  rendered(): void;
  interact(): void;
  /** Mark the frames of these areas, or none. */
  highlight(ids: number[] | null): void;
  invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
  edit(edit: PlateEdit): Promise<unknown>;
  label(key: string): string;
}
export function setupSubtitlePlates(options: Options) {
  const { host, tip } = options;
  const plates = new Map<number, Plate>();
  const text = new Map<number, string>();
  let snapshot: AreasSnapshot = { revision: 0, autoFind: false, areas: [], pins: [] };
  let captureExcluded = false;
  let monitor: CaptureMonitor | undefined;
  // Counted per app run. sessionStorage survives the overlay's recovery reload
  // and ends with the WebView when the app exits.
  let { tipsShown, doubleClickUsed } = loadTipState();
  let active = false;
  let exiting = false;
  let session = 0;
  let tipTimer = 0;
  let tipPlate = 0;

  const pinOf = (plate: number) => snapshot.pins.find((pin) => pin.plate === plate);
  const hasLine = (plate: Plate) => plate.areas.some((area) => text.get(area.id));
  const viewport = () => ({ width: innerWidth, height: innerHeight });
  const liveAreas = () =>
    snapshot.areas.map((area) => ({ ...area, ...(options.region(area.id) ?? area) }));
  const shownRects = (except?: number) =>
    [...plates.values()]
      .filter(
        (plate) => plate.id !== except && plate.placed && plate.root.classList.contains("visible"),
      )
      .map((plate) => ({ plate: plate.id, rect: plate.placed! }));

  function send(edit: PlateEdit) {
    return options.edit(edit).catch((reason) => console.warn("Could not change the plate", reason));
  }

  function endGlide(plate: Plate) {
    clearTimeout(plate.glideTimer);
    plate.glideTimer = 0;
    plate.resetFrom = null;
    plate.root.classList.remove("plate-glide");
  }

  function mark(plate: Plate, target: number | null) {
    plate.target = target;
    for (const other of plates.values())
      other.root.toggleAttribute("data-drop", other.id === target);
    plate.root.toggleAttribute("data-merging", target !== null);
    const linked =
      target === null ? plate.areas : [...plate.areas, ...(plates.get(target)?.areas ?? [])];
    options.highlight(linked.map((area) => area.id));
  }

  function renderPlate(plate: Plate, crops: CaptureRegion[], taken: CaptureRegion[]) {
    const areas = liveAreas().filter((area) => area.plate === plate.id);
    const home = homeArea(areas);
    if (!home) return;
    const pin = plate.draft ?? pinOf(plate.id);
    const showsTip = !!tipTimer && tipPlate === plate.id;
    // A plate with no line stays away; the island says what is going on.
    const visible = active && (hasLine(plate) || !!plate.gesture || !!plate.grace);
    plate.placeholder.hidden = hasLine(plate) || (!visible && !showsTip);
    plate.root.toggleAttribute("data-pinned", !!pinOf(plate.id));
    plate.root.style.width = home.width + "px";
    plate.root.style.minHeight = "";
    const height = plate.root.getBoundingClientRect().height;
    const scale = monitor?.scaleFactor ?? devicePixelRatio;
    const tipSpot = (rect: CaptureRegion) =>
      captureExcluded ? rect : outsideCapture(rect, crops, viewport(), scale);
    const { placed, covers, settled } = placePlate({
      pin,
      home,
      height: height || Math.round(parseFloat(getComputedStyle(plate.root).fontSize) * 1.4 + 54),
      crops,
      taken,
      viewport: viewport(),
      scale,
      captureExcluded,
      mode: options.initialPosition(),
      gap: options.gap,
      settled: plate.settled,
    });
    if (covers) plate.root.style.minHeight = home.height + "px";
    plate.placed = placed;
    plate.root.toggleAttribute("data-covers", covers);
    if (plate.resetFrom) {
      const from = plate.resetFrom;
      if (
        !placed ||
        (!captureExcluded && crops.some((crop) => resetCrossesRegion(from, placed, crop, scale)))
      ) {
        endGlide(plate);
      } else if (!plate.glideTimer) {
        plate.root.classList.add("plate-glide");
        plate.glideTimer = window.setTimeout(() => {
          endGlide(plate);
          render();
        }, 200);
      }
    }
    if (placed) {
      plate.root.style.left = placed.x + "px";
      plate.root.style.top = placed.y + "px";
    }
    const painted = visible && !!placed;
    // An area in the hand also blocks its old spot, so the side is not final.
    const still = snapshot.areas.some((area) => sameRect(area, home));
    if (painted) plate.settled = still ? settled : undefined;
    plate.root.style.visibility = !placed ? "hidden" : "";
    plate.reset.hidden = !pinOf(plate.id) || !painted;
    plate.split.hidden = plate.areas.length < 2 || !painted;
    plate.merge.hidden = plates.size < 2 || !painted;
    plate.root.toggleAttribute("data-tools-below", !!placed && placed.y < TOOLS_ROOM);
    plate.root.tabIndex = painted ? 0 : -1;
    plate.root.classList.toggle("visible", painted);
    plate.root.classList.toggle("hidden", !painted);
    // A plate in the hand takes no room: the plate it is dropped on must stay put.
    if (painted && placed && !plate.draft) taken.push(placed);
    if (showsTip) {
      const caption =
        placed &&
        tipSpot(
          resetTipPlacement(
            placed,
            { width: tip.offsetWidth, height: tip.offsetHeight },
            viewport(),
          ),
        );
      tip.hidden = !caption;
      if (caption) {
        tip.style.left = caption.x + "px";
        tip.style.top = caption.y + "px";
      }
    }
  }

  function render() {
    if (exiting) return;
    const crops: CaptureRegion[] = liveAreas();
    for (const area of snapshot.areas) crops.push(area);
    const taken: CaptureRegion[] = [];
    if (!tipTimer) tip.hidden = true;
    // Plates the user placed keep their spot; the others fit around them.
    const rank = (plate: Plate) => (plate.draft ? 2 : pinOf(plate.id) ? 0 : 1);
    const ordered = [...plates.values()].sort((a, b) => rank(a) - rank(b));
    for (const plate of ordered) renderPlate(plate, crops, taken);
    options.rendered();
  }

  function reset(plate: Plate, byButton: boolean) {
    if (!pinOf(plate.id) || !plate.placed) return;
    const next = afterReset(tipsShown, doubleClickUsed, byButton);
    tipsShown = next.tipsShown;
    doubleClickUsed = next.doubleClickUsed;
    saveTipState({ tipsShown, doubleClickUsed });
    snapshot = { ...snapshot, pins: snapshot.pins.filter((pin) => pin.plate !== plate.id) };
    endGlide(plate);
    plate.resetFrom = plate.placed;
    clearTimeout(plate.grace);
    plate.grace = window.setTimeout(() => {
      plate.grace = 0;
      render();
    }, 2000);
    clearTimeout(tipTimer);
    tipPlate = plate.id;
    tipTimer = next.showTip
      ? window.setTimeout(() => {
          tipTimer = 0;
          render();
        }, 2500)
      : 0;
    void send({ kind: "unpin", plate: plate.id });
    render();
  }

  function pin(plate: Plate, point: Point) {
    snapshot = withPin(snapshot, plate.id, point);
  }

  function savePin(plate: Plate) {
    if (!plate.keyTimer) return;
    clearTimeout(plate.keyTimer);
    plate.keyTimer = 0;
    const saved = pinOf(plate.id);
    if (saved) void send({ kind: "pin", plate: plate.id, x: saved.x, y: saved.y });
  }

  function drop(plate: Plate) {
    savePin(plate);
    clearTimeout(plate.grace);
    clearTimeout(plate.glideTimer);
    plate.root.remove();
    plates.delete(plate.id);
  }

  function paintLines(plate: Plate) {
    const wanted = new Set(plate.areas.map((area) => area.id));
    for (const line of [...plate.lines.children] as HTMLElement[]) {
      if (!wanted.has(Number(line.dataset.area))) line.remove();
    }
    for (const area of plate.areas) {
      let line = plate.lines.querySelector<HTMLElement>(`[data-area="${area.id}"]`);
      if (!line) {
        line = document.createElement("div");
        line.className = "subtitle-text";
        line.dir = "auto";
        line.dataset.area = String(area.id);
        options.styleLine(line);
      }
      // Lines keep the order of their areas on screen, top to bottom.
      plate.lines.append(line);
      const value = text.get(area.id) ?? "";
      if (line.textContent !== value) line.textContent = value;
      line.hidden = !value;
    }
  }

  function relabel() {
    for (const plate of plates.values()) {
      plate.root.setAttribute("aria-label", options.label("overlay.movePlate"));
      plate.placeholder.textContent = options.label("overlay.dragPlate");
      for (const [tool, key] of [
        [plate.reset, "overlay.resetPlate"],
        [plate.split, "overlay.splitPlate"],
        [plate.merge, "overlay.mergePlate"],
      ] as const) {
        tool.title = options.label(key);
        tool.setAttribute("aria-label", tool.title);
      }
    }
  }

  const gestures: PlateGestures = {
    options,
    active: () => active,
    render,
    send,
    mark,
    reset,
    pin,
    endGlide,
    shownRects,
    savePin,
    hideTip() {
      clearTimeout(tipTimer);
      tipTimer = 0;
    },
  };
  window.addEventListener("resize", render);
  return {
    render,
    relabel,
    restyle() {
      for (const line of host.querySelectorAll<HTMLElement>(".subtitle-text"))
        options.styleLine(line);
      for (const plate of plates.values()) plate.settled = undefined;
      render();
    },
    sync(next: AreasSnapshot, redrawn?: number) {
      snapshot = preparePlateSnapshot(next, snapshot, plates, text, redrawn);
      const groups = plateGroups(next.areas);
      for (const plate of [...plates.values()]) if (!groups.has(plate.id)) drop(plate);
      for (const id of [...text.keys()])
        if (!next.areas.some((area) => area.id === id)) text.delete(id);
      for (const [id, areas] of groups) {
        let plate = plates.get(id);
        if (!plate) {
          plate = {
            ...buildPlate(host, id),
            id,
            areas,
            gesture: null,
            draft: null,
            placed: null,
            resetFrom: null,
            glideTimer: 0,
            grace: 0,
            keyTimer: 0,
            target: null,
          };
          plates.set(id, plate);
          wirePlate(plate, gestures);
        }
        plate.areas = areas;
        paintLines(plate);
      }
      relabel();
      render();
    },
    dragging: () => [...plates.values()].some((plate) => plate.gesture),
    /** The rectangles of the plates on screen, for the island and for hit tests. */
    rects: () => shownRects().map((shown) => shown.rect),
    takesPointer: (point: Point) =>
      !exiting && [...plates.values()].some((plate) => plateTakes(plate, point)),
    current: (area: number) => text.get(area) ?? "",
    /** Set an area's line. `undefined` leaves the text and only redraws. */
    line(area: number, value?: string) {
      if (value !== undefined) {
        if (value) text.set(area, value);
        else text.delete(area);
        const plate = [...plates.values()].find((p) => p.areas.some((a) => a.id === area));
        if (plate) paintLines(plate);
      }
      render();
    },
    clear() {
      text.clear();
      for (const plate of plates.values()) paintLines(plate);
      render();
    },
    finishFade() {
      exiting = false;
      host.classList.remove("exiting");
      this.clear();
    },
    closeSession(fade = false) {
      ++session;
      active = false;
      captureExcluded = false;
      exiting = fade && shownRects().length > 0;
      host.classList.toggle("exiting", exiting);
      tip.hidden = true;
      clearTimeout(tipTimer);
      tipTimer = 0;
      for (const plate of plates.values()) {
        savePin(plate);
        if (plate.gesture && plate.root.hasPointerCapture(plate.gesture.id))
          plate.root.releasePointerCapture(plate.gesture.id);
        plate.gesture = null;
        plate.draft = null;
        plate.root.removeAttribute("data-moving");
        plate.settled = undefined;
        endGlide(plate);
        clearTimeout(plate.grace);
        plate.grace = 0;
      }
      if (!exiting) text.clear();
      monitor = undefined;
      options.highlight(null);
      if (!exiting) for (const plate of plates.values()) paintLines(plate);
      render();
      return session;
    },
    async restore(token: number) {
      if (token !== session) return false;
      try {
        const settings = (await options.invoke("get_subtitle_plate")) as PlateSettings;
        if (token !== session) return false;
        monitor = settings.monitor;
        captureExcluded = settings.captureExcluded === true;
      } catch (reason) {
        console.warn("Could not read the plate settings", reason);
      }
      if (token !== session) return false;
      active = true;
      render();
      return true;
    },
  };
}
