// Tells when nobody has touched the page for a while, and when somebody is back. It knows
// nothing about what is on the page: anything that moves can go to sleep by it.

const SIGNS = [
  "pointermove",
  "pointerdown",
  "touchstart",
  "touchmove",
  "wheel",
  "scroll",
  "keydown",
  "focus",
  "resize",
];

/**
 * Calls `doze` after `after` milliseconds without a sign of anybody, and `stir` at the first
 * sign after that. Returns a function that counts as such a sign.
 */
export function idle({ after, doze, stir, signal }) {
  let last = performance.now();
  let away = false;
  let spot = "";
  let timer = 0;
  // One timer that looks when the last sign was, so that a sign itself costs next to nothing.
  function wait(time) {
    timer = setTimeout(() => {
      const left = after - (performance.now() - last);
      if (left > 0) return wait(left);
      away = true;
      doze();
    }, time);
  }
  function here() {
    last = performance.now();
    if (!away) return;
    away = false;
    wait(after);
    stir();
  }
  function sign(event) {
    if (event.type === "pointermove") {
      // The page moving under a pointer that lies still is nobody.
      const now = `${event.screenX},${event.screenY}`;
      if (now === spot) return;
      spot = now;
    }
    here();
  }
  for (const type of SIGNS) addEventListener(type, sign, { capture: true, passive: true, signal });
  document.addEventListener("visibilitychange", () => document.hidden || here(), { signal });
  signal.addEventListener("abort", () => clearTimeout(timer));
  wait(after);
  return here;
}
