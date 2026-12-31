import { expect } from "@playwright/test";
import { openOverlay, test } from "./overlay-fixture.mjs";

// Holds the island at one moment of its change of width.
const hold = (page, at) =>
  page.evaluate((at) => {
    const island = document.querySelector("#translation-island");
    const [size] = island.getAnimations();
    size.pause();
    size.currentTime = at;
    const box = (selector) => island.querySelector(selector).getBoundingClientRect();
    const { left, right, width } = island.getBoundingClientRect();
    return {
      width,
      before: box("#island-pair").left - left,
      after: right - box("#exit-translation-button").right,
      target: Number.parseFloat(island.style.width),
    };
  }, at);
const rested = (page) =>
  page.evaluate(() => {
    const [size] = document.querySelector("#translation-island").getAnimations();
    size?.finish();
    return size?.finished.then(() => {});
  });

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openOverlay(page, { x: 200, y: 400, width: 600, height: 60 });
  // A slow first load may already have gone on from the opening face to waiting.
  await expect(page.locator("#translation-island")).toHaveAttribute(
    "data-state",
    /started|waiting/,
  );
  await rested(page);
});

test("both ends of the island stay whole while the latency makes room for itself", async ({
  page,
}) => {
  const from = (await page.locator("#translation-island").boundingBox()).width;
  await page.evaluate(() => {
    window.overlayTest.emit("subtitle-activity", {
      sessionId: window.overlayTest.sessionId,
      captureId: 1,
      state: "active",
    });
    window.overlayTest.line(2, 640, "gpu");
  });
  await expect(page.locator("#translation-island")).toHaveAttribute("data-state", "controls", {
    timeout: 5000,
  });
  for (const at of [0, 40, 120]) {
    const seen = await hold(page, at);
    expect(seen.width).toBeGreaterThanOrEqual(from - 1);
    expect(seen.width).toBeLessThan(seen.target);
    expect(seen.before).toBeGreaterThanOrEqual(0);
    expect(seen.after).toBeGreaterThanOrEqual(0);
  }
  await rested(page);
  await expect(page.locator(".island-face")).not.toHaveClass(/gliding/);
});

test("the island narrows smoothly after a language is chosen", async ({ page }) => {
  await page.evaluate(() => window.overlayTest.line(2, 640, "gpu"));
  const island = page.locator("#translation-island");
  await expect(island).toHaveAttribute("data-state", "controls", { timeout: 5000 });
  await rested(page);
  const from = (await island.boundingBox()).width;
  await island.locator(".language-target").click();
  // The size it starts to change is held before the first frame of the change.
  await page.evaluate(() => {
    const island = document.querySelector("#translation-island");
    const animate = island.animate;
    window.starts = [];
    island.animate = function (frames, timing) {
      window.starts.push([frames.map((frame) => Number.parseFloat(frame.width)), timing.duration]);
      return animate.call(this, frames, timing);
    };
  });
  await page.getByRole("listbox").getByRole("option", { name: "German", exact: true }).click();
  await expect(island.locator(".language-target")).toContainText("German");
  await expect(page.locator(".island-face")).not.toHaveClass(/gliding/);
  const starts = await page.evaluate(() => window.starts);
  const to = (await island.boundingBox()).width;
  expect(to).toBeLessThan(from - 50);
  expect(starts[0][0][0]).toBeCloseTo(from, 0);
  expect(starts.at(-1)[0][1]).toBeCloseTo(to, 0);
  // Once for the latency that leaves and once for the shorter name, then it is left to finish.
  expect(starts.length).toBeLessThanOrEqual(2);
  for (const [, duration] of starts) expect(duration).toBeGreaterThan(200);
});

test("with reduced motion the island takes its new width at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => window.overlayTest.line(2, 640, "gpu"));
  const island = page.locator("#translation-island");
  await expect(island).toHaveAttribute("data-state", "controls", { timeout: 5000 });
  await expect(page.locator(".island-face")).not.toHaveClass(/gliding/);
  expect(await island.evaluate((el) => el.getAnimations().length)).toBe(0);
});

test("Minimal's languages keep their own ground through the change of a language", async ({
  page,
}) => {
  await page.evaluate(() =>
    window.overlayTest.emit("ui-appearance-changed", {
      family: "minimal",
      mode: "light",
      theme: "midnight",
      reduceMotion: false,
    }),
  );
  const pair = page.locator("#island-pair");
  // As painted: a mix of two colours is computed in another colour space.
  const ground = () =>
    pair.evaluate((el) => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 1, height: 1 });
      const context = canvas.getContext("2d");
      context.fillStyle = getComputedStyle(el).backgroundColor;
      context.fillRect(0, 0, 1, 1);
      return [...context.getImageData(0, 0, 1, 1).data];
    });
  await expect(page.locator("#translation-island")).toHaveAttribute("data-theme", "minimal-light");
  // Its own ground is there once the change of theme has faded in.
  const own = [221, 229, 237, 255];
  await expect.poll(ground).toEqual(own);
  await page.evaluate(() => {
    const pair = document.querySelector("#island-pair");
    pair.addEventListener("animationstart", () => {
      const flash = pair.getAnimations().find((one) => one.animationName);
      flash.pause();
      flash.currentTime = flash.effect.getComputedTiming().endTime - 0.01;
    });
  });
  await pair.locator(".language-target").click();
  await page.getByRole("listbox").getByRole("option", { name: "German", exact: true }).click();
  await expect(pair).toHaveClass(/flash/);
  await expect.poll(ground).toEqual(own);
});
