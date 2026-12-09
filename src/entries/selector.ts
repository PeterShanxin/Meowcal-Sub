import "../scripts/region-geometry.js";
import "../scripts/selector-geometry.js";
import "../scripts/overlay-geometry.js";
import "../scripts/tauri-bridge.js";
import "../scripts/selector.js";

import { initializeOverlayLocale } from "../scripts/overlay-i18n.js";
import { followAppAppearance } from "../ui/theme";
document.addEventListener("DOMContentLoaded", initializeOverlayLocale);
document.addEventListener("DOMContentLoaded", () => void followAppAppearance(document.body));

const frame = () => new Promise<number>((done) => requestAnimationFrame(done));

/* Resolves once two frames in a row arrive on time, so an animation started
   afterwards is not eaten by the first paint of the full-screen snapshot. */
async function framesSettled(limitMs = 700): Promise<void> {
  const start = performance.now();
  let last = await frame();
  let smooth = 0;
  while (smooth < 2 && last - start < limitMs) {
    const now = await frame();
    smooth = now - last < 24 ? smooth + 1 : 0;
    last = now;
  }
}

// The window is reused, so its bars ease in again each time it opens, once the
// desktop snapshot has decoded and painted.
async function replayEntrance(): Promise<void> {
  const bars = [...document.querySelectorAll(".instructions, .screen-hint")];
  const animations = bars.flatMap((bar) => bar.getAnimations());
  for (const animation of animations) {
    animation.pause();
    animation.currentTime = 0;
  }
  const snapshot = document.querySelector<HTMLImageElement>("#desktop-snapshot");
  await snapshot?.decode().catch(() => undefined);
  await framesSettled();
  for (const animation of animations) animation.play();
}
document.addEventListener("DOMContentLoaded", () => {
  void window.TauriBridge.event.listen("selector-opened", () => void replayEntrance());
});
