import type { CaptureMonitor, CaptureRegion, PlatePreferences } from "../ui/contracts";
import {
  afterReset,
  clampPin,
  resetCrossesRegion,
  resetTipPlacement,
  outsideCapture,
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
  scheduleClip(): void;
  interact(): void;
  invoke(command: string, args?: Record<string, unknown>): Promise<unknown>;
}
const element = (id: string) => document.getElementById(id)!;
const empty = (): PlatePreferences => ({
  pin: null,
  buttonResetTips: 0,
  doubleClickLearned: false,
});

export function setupSubtitlePlate(options: Options) {
  const plate = element("subtitle-container");
  const frame = element("capture-frame");
  const resetButton = element("reset-plate");
  const placeholder = element("plate-placeholder");
  const tip = element("plate-tip");
  let captureExcluded = false;
  let preferences = empty();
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
    glideTimer = 0;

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
    placed = position(desired);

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
    plate.classList.toggle("visible", painted);
    plate.classList.toggle("hidden", !painted);
    options.scheduleClip();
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
    const { showTip, buttonResetTips, doubleClickLearned } = afterReset(
      preferences.buttonResetTips,
      preferences.doubleClickLearned,
      byButton,
    );
    preferences = { pin: null, buttonResetTips, doubleClickLearned };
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
