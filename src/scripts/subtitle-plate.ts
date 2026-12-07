import type { CaptureMonitor, CaptureRegion, PlatePreferences } from "../ui/contracts";
import {
  afterReset,
  clampPin,
  resetCrossesRegion,
  resetTipPlacement,
  outsideCapture,
  placeDefaultSubtitle,
} from "./subtitle-pin";
import type { Point } from "./subtitle-pin";

type PlateSettings = {
  captureExcluded: boolean;
  preferences: PlatePreferences | null;
  monitor?: CaptureMonitor;
};
type Rect = { left: number; top: number; width: number; height: number };
interface Options {
  region(): CaptureRegion | null;
  committedRegion(): CaptureRegion | null;
  controlsActive(): boolean;
  defaultPlacement(height: number): Rect;
  rendered(): void;
  interact(): void;
  invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
}
const element = (id: string) => document.getElementById(id)!;
const KEY_STEPS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};
const empty = (): PlatePreferences => ({ pin: null });
const TIP_STATE_KEY = "meowcal.resetTip";
function loadTipState(): { tipsShown: number; doubleClickUsed: boolean } {
  const fresh = { tipsShown: 0, doubleClickUsed: false };
  try {
    const saved = JSON.parse(sessionStorage.getItem(TIP_STATE_KEY) ?? "null");
    return Number.isInteger(saved?.tipsShown) && typeof saved?.doubleClickUsed === "boolean"
      ? { tipsShown: saved.tipsShown, doubleClickUsed: saved.doubleClickUsed }
      : fresh;
  } catch {
    return fresh;
  }
}

export function setupSubtitlePlate(options: Options) {
  const plate = element("subtitle-container");
  const frame = element("capture-frame");
  const resetButton = element("reset-plate");
  const placeholder = element("plate-placeholder");
  const tip = element("plate-tip");
  let captureExcluded = false;
  let preferences = empty();
  // Counted per app run. sessionStorage survives the overlay's recovery reload
  // (`liveness::recover_overlay`) and ends with the WebView when the app exits.
  let { tipsShown, doubleClickUsed } = loadTipState();
  let monitor: CaptureMonitor | undefined;
  let active = false;
  let exiting = false;
  let hasLine = false;
  let session = 0;
  let saving = Promise.resolve();
  let gesture: { id: number; start: Point; origin: Point; moved: boolean } | null = null;
  let draft: Point | null = null;
  let placed: CaptureRegion | null = null;
  let resetFrom: CaptureRegion | null = null;
  let grace = 0,
    tipTimer = 0,
    glideTimer = 0,
    keySaveTimer = 0;

  function endGlide() {
    clearTimeout(glideTimer);
    glideTimer = 0;
    resetFrom = null;
    plate.classList.remove("plate-glide");
  }

  function render() {
    const region = options.region();
    if (!region || exiting) return;
    const visible = active && (hasLine || options.controlsActive() || !!gesture || !!grace);
    placeholder.hidden = hasLine || (!visible && !tipTimer);
    plate.toggleAttribute("data-pinned", !!preferences.pin);
    plate.style.width = region.width + "px";
    const viewport = { width: innerWidth, height: innerHeight };
    const height = plate.getBoundingClientRect().height;
    const home = options.defaultPlacement(visible || tipTimer ? height : 0);
    const pin = draft ?? preferences.pin;
    const desired = pin
      ? clampPin(pin, { width: region.width, height }, viewport)
      : { x: home.left, y: home.top, width: home.width, height: home.height };
    const scale = monitor?.scaleFactor ?? devicePixelRatio;
    const committed = options.committedRegion();
    const crops = committed && committed !== region ? [region, committed] : [region];
    const position = (rect: CaptureRegion) =>
      captureExcluded ? rect : outsideCapture(rect, crops, viewport, scale);
    placed = pin
      ? position(desired)
      : placeDefaultSubtitle(desired, crops, viewport, scale, captureExcluded);

    tip.hidden = !tipTimer || !placed;
    if (tipTimer && placed) {
      const caption = position(
        resetTipPlacement(placed, { width: tip.offsetWidth, height: tip.offsetHeight }, viewport),
      );
      tip.hidden = !caption;
      if (caption) {
        tip.style.left = caption.x + "px";
        tip.style.top = caption.y + "px";
      }
    }
    if (resetFrom) {
      if (
        !placed ||
        (!captureExcluded &&
          crops.some((crop) => resetCrossesRegion(resetFrom!, placed!, crop, scale)))
      ) {
        endGlide();
      } else if (!glideTimer) {
        plate.classList.add("plate-glide");
        glideTimer = window.setTimeout(() => {
          endGlide();
          render();
        }, 200);
      }
    }
    if (placed) {
      plate.style.left = placed.x + "px";
      plate.style.top = placed.y + "px";
    }
    const painted = visible && !!placed;
    plate.style.visibility = !placed ? "hidden" : "";
    resetButton.hidden = !preferences.pin || !painted;
    plate.tabIndex = painted ? 0 : -1;
    plate.classList.toggle("visible", painted);
    plate.classList.toggle("hidden", !painted);
    options.rendered();
  }

  function save() {
    if (!monitor) return;
    const overlayEdit = { kind: "plate", monitor, preferences: structuredClone(preferences) };
    saving = saving
      .then(async () => {
        await options.invoke("save_settings", { overlayEdit });
      })
      .catch((reason) => console.warn("Could not save subtitle position", reason));
  }

  function reset(byButton: boolean) {
    if (!preferences.pin || !placed) return;
    const next = afterReset(tipsShown, doubleClickUsed, byButton);
    tipsShown = next.tipsShown;
    doubleClickUsed = next.doubleClickUsed;
    sessionStorage.setItem(TIP_STATE_KEY, JSON.stringify({ tipsShown, doubleClickUsed }));
    const showTip = next.showTip;
    preferences = { pin: null };
    endGlide();
    resetFrom = placed;
    clearTimeout(grace);
    grace = window.setTimeout(() => {
      grace = 0;
      render();
    }, 2000);
    clearTimeout(tipTimer);
    tipTimer = showTip
      ? window.setTimeout(() => {
          tipTimer = 0;
          render();
        }, 2500)
      : 0;
    save();
    render();
  }

  plate.addEventListener("pointerdown", (event) => {
    if (
      !active ||
      !monitor ||
      !placed ||
      gesture ||
      event.button !== 0 ||
      resetButton.contains(event.target as Node)
    )
      return;
    const rect = plate.getBoundingClientRect();
    endGlide();
    gesture = {
      id: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      origin: { x: rect.left, y: rect.top },
      moved: false,
    };
    plate.setPointerCapture(event.pointerId);
    options.interact();
  });
  plate.addEventListener("pointermove", (event) => {
    if (!gesture || gesture.id !== event.pointerId) return;
    const dx = event.clientX - gesture.start.x,
      dy = event.clientY - gesture.start.y;
    if (!gesture.moved && Math.hypot(dx, dy) < 4) return;
    if (!gesture.moved) {
      clearTimeout(tipTimer);
      tipTimer = 0;
    }
    gesture.moved = true;
    plate.toggleAttribute("data-moving", true);
    draft = { x: gesture.origin.x + dx, y: gesture.origin.y + dy };
    render();
  });
  function finish(event: PointerEvent) {
    if (!gesture || gesture.id !== event.pointerId) return;
    if (event.type === "pointerup" && gesture.moved && placed && monitor) {
      preferences.pin = { monitor, x: placed.x, y: placed.y };
      save();
    }
    gesture = null;
    draft = null;
    if (plate.hasPointerCapture(event.pointerId)) plate.releasePointerCapture(event.pointerId);
    plate.removeAttribute("data-moving");
    render();
  }
  plate.addEventListener("pointerup", finish);
  plate.addEventListener("pointercancel", finish);
  plate.addEventListener("lostpointercapture", finish);
  plate.addEventListener("dblclick", (event) => {
    if (!resetButton.contains(event.target as Node)) reset(false);
  });
  resetButton.addEventListener("click", () => reset(true));
  resetButton.addEventListener("focusin", options.interact);
  plate.addEventListener("focus", options.interact);
  // Arrow keys move the plate by the same clamp and placement rules as a drag;
  // Shift takes larger steps. The pin is saved once the keys go quiet.
  plate.addEventListener("keydown", (event) => {
    const step = KEY_STEPS[event.key];
    if (!step || event.target !== plate || !active || !monitor || !placed || gesture) return;
    event.preventDefault();
    const distance = event.shiftKey ? 40 : 8;
    endGlide();
    clearTimeout(tipTimer);
    tipTimer = 0;
    preferences.pin = {
      monitor,
      x: placed.x + step.x * distance,
      y: placed.y + step.y * distance,
    };
    options.interact();
    render();
    if (placed) preferences.pin = { monitor, x: placed.x, y: placed.y };
    clearTimeout(keySaveTimer);
    keySaveTimer = window.setTimeout(() => {
      keySaveTimer = 0;
      save();
    }, 400);
  });

  new MutationObserver(render).observe(frame, { attributes: true, attributeFilter: ["class"] });
  new ResizeObserver(render).observe(plate);
  window.addEventListener("resize", render);
  return {
    render,
    dragging: () => !!gesture,
    line(visible: boolean) {
      hasLine = visible;
      render();
    },
    finishFade() {
      exiting = false;
      element("subtitle-text").textContent = "";
      render();
    },
    closeSession(fade = false) {
      if (keySaveTimer) save();
      clearTimeout(keySaveTimer);
      keySaveTimer = 0;
      ++session;
      active = false;
      captureExcluded = false;
      exiting = fade && plate.classList.contains("visible");
      if (!exiting) element("subtitle-text").textContent = "";
      tip.hidden = true;
      hasLine = false;
      if (gesture && plate.hasPointerCapture(gesture.id)) plate.releasePointerCapture(gesture.id);
      gesture = null;
      draft = null;
      plate.removeAttribute("data-moving");
      endGlide();
      clearTimeout(grace);
      clearTimeout(tipTimer);
      grace = tipTimer = 0;
      monitor = undefined;
      preferences = empty();
      render();
      return session;
    },
    async restore(token: number) {
      if (token !== session) return false;
      await saving;
      try {
        const settings = (await options.invoke("get_subtitle_plate")) as PlateSettings;
        if (token !== session) return false;
        monitor = settings.monitor;
        captureExcluded = settings.captureExcluded === true;
        preferences = settings.preferences ?? empty();
      } catch (reason) {
        console.warn("Could not restore subtitle position", reason);
      }
      if (token !== session) return false;
      active = true;
      render();
      return true;
    },
  };
}
