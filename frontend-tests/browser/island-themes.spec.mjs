import { expect } from "@playwright/test";
import { openOverlay, test } from "./overlay-fixture.mjs";

const wear = (page, family) =>
  page.evaluate(
    (family) =>
      window.overlayTest.emit("ui-appearance-changed", {
        family,
        mode: "dark",
        theme: "midnight",
        reduceMotion: true,
      }),
    family,
  );
const waiting = (page) =>
  page.evaluate(() =>
    window.overlayTest.emit("subtitle-activity", {
      sessionId: window.overlayTest.sessionId,
      captureId: 9,
      state: "waiting",
    }),
  );

test("the cat on Sketch's island opens its eyes for a subtitle and closes them without one", async ({
  page,
}) => {
  await openOverlay(page);
  await wear(page, "sketch");
  const cat = page.locator(".island-cat");
  await page.evaluate(() => window.overlayTest.line());
  await expect(page.locator(".island-face")).toHaveAttribute("data-kind", "controls");
  await expect(cat.locator(".art-open")).toBeVisible();
  await expect(cat.locator(".art-shut")).toBeHidden();
  await waiting(page);
  await expect(page.locator(".island-face")).toHaveAttribute("data-kind", "waiting");
  await expect(cat.locator(".art-shut")).toBeVisible();
  await expect(cat.locator(".art-open")).toBeHidden();
});

test("each theme cuts the island its own corners, and only Sketch has the cat", async ({
  page,
}) => {
  await openOverlay(page);
  await page.evaluate(() => window.overlayTest.line());
  const island = page.locator("#translation-island");
  for (const [family, corner] of [
    ["minimal", "7px"],
    ["sketch", "13px 15px"],
    ["classic", "20px"],
  ]) {
    await wear(page, family);
    await expect(island).toHaveAttribute("data-family", family);
    const cut = () => island.evaluate((el) => getComputedStyle(el).borderTopLeftRadius);
    if (family !== "classic") await expect.poll(cut).toBe(corner);
    else expect(parseFloat(await cut())).toBeGreaterThan(15);
    await expect(page.locator(".island-cat")).toBeVisible({ visible: family === "sketch" });
  }
});
