import type { CaptureRegion } from "../ui/contracts";

type Size = { width: number; height: number };
type Side = "above" | "below";

declare global {
  interface Window {
    SelectorGeometry: {
      actionBarSide(box: CaptureRegion, viewport: Size, bar: Size): Side;
      actionBarPosition(
        box: CaptureRegion,
        viewport: Size,
        bar: Size,
        side: Side,
      ): { left: number; top: number };
    };
  }
}

type Notice = { render(region: CaptureRegion, viewport: Size, scale: number): boolean };

// The taller bar with the notice starts below the hint at the top of the screen.
const NOTICE_MIN_TOP = 76;

/** Keeps the selector's buttons beside the selection. */
export function createActionBar(bar: HTMLElement, notice: Notice) {
  const { actionBarPosition, actionBarSide } = window.SelectorGeometry;
  let region: CaptureRegion | null = null;
  let side: Side = "below";
  let held = false;

  function place(next: CaptureRegion) {
    region = next;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const noticeShown = notice.render(region, viewport, window.devicePixelRatio);
    const size = { width: bar.offsetWidth, height: bar.offsetHeight };
    if (!held) side = actionBarSide(region, viewport, size);
    const { left, top } = actionBarPosition(region, viewport, size, side);
    bar.style.left = `${left}px`;
    bar.style.top = `${noticeShown ? Math.max(NOTICE_MIN_TOP, top) : top}px`;
  }

  // A language or font change resizes the bar, which could push it past the screen edge.
  new ResizeObserver(() => {
    if (region && bar.offsetWidth) place(region);
  }).observe(bar);

  return {
    place,
    /** Until release, the bar keeps its side of the selection and ignores the pointer. */
    hold() {
      held = true;
      bar.classList.add("held");
    },
    release() {
      held = false;
      bar.classList.remove("held");
    },
  };
}
