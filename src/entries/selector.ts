import "../scripts/region-geometry.js";
import "../scripts/selector-geometry.js";
import "../scripts/overlay-geometry.js";
import "../scripts/tauri-bridge.js";
import "../scripts/selector.js";

import { prefersReducedMotion } from "../scripts/island-motion";
import { initializeOverlayLocale } from "../scripts/overlay-i18n.js";
import { followAppAppearance, installMotionTokens } from "../ui/theme";
installMotionTokens();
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

async function waitForExit(): Promise<void> {
  const bars = document.querySelectorAll(".instructions, .screen-hint, .action-buttons.visible");
  const exits = [...bars].flatMap((bar) =>
    bar.getAnimations().map((animation) => animation.finished),
  );
  if (!exits.length) return;

  // A paused animation must not trap the user in the full-screen selector.
  let timeout: number | undefined;
  const limit = new Promise<void>((done) => {
    timeout = window.setTimeout(done, 1000);
  });
  await Promise.race([Promise.allSettled(exits), limit]);
  window.clearTimeout(timeout);
}

declare global {
  interface Window {
    selectorLeave<T>(close: () => Promise<T>): Promise<T>;
  }
}

/* The window is hidden and reused, and it shows its last frame when it opens
   again. Even without animation, give it a frame with the bars hidden. */
window.selectorLeave = async (close) => {
  document.body.classList.add("selector-leaving");
  if (!prefersReducedMotion()) await waitForExit();
  await frame();
  try {
    return await close();
  } catch (error) {
    document.body.classList.remove("selector-leaving");
    throw error;
  }
};

// Each open eases the bars in once the desktop snapshot has decoded and painted.
async function replayEntrance(): Promise<void> {
  document.body.classList.remove("selector-leaving");
  const bars = [...document.querySelectorAll(".instructions, .screen-hint")];
  const animations = bars.flatMap((bar) => bar.getAnimations({ subtree: true }));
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

import { decorateWindowIcons } from "../ui/inline-icons";
document.addEventListener("DOMContentLoaded", decorateWindowIcons);
