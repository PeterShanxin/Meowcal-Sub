import { expect } from "@playwright/test";
import { moveCursor, openOverlay, test } from "./overlay-fixture.mjs";

test("first stationary OS hover and successive island controls show their own tooltip", async ({
  page,
}) => {
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openOverlay(page);
  await page.evaluate(() => window.overlayTest.line());
  await page.clock.runFor(3100);
  const tooltip = page.locator("#island-tooltip");
  const hover = async (selector) => {
    const rect = await page.locator(selector).boundingBox();
    expect(rect).not.toBeNull();
    await moveCursor(page, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
    await page.clock.runFor(900);
  };

  // The simulated OS cursor moves without a DOM pointerenter.
  await hover("#settings-button");
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toHaveText("Subtitle style");
  await expect(tooltip).toHaveCSS("pointer-events", "none");
  await page.evaluate(() => window.overlayTest.line(2, 900));
  await page.clock.runFor(300);
  await expect(tooltip).toHaveText("Subtitle style");
  await hover("#exit-translation-button");
  await expect(tooltip).toHaveText("Exit translation");
  await hover("#island-pair .language-swap");
  await expect(tooltip).toHaveText("Swap");
  await moveCursor(page, { x: 900, y: 500 });
  await page.clock.runFor(450);
  await expect(tooltip).toBeHidden();
  await page.clock.runFor(4500);
  await expect(page.locator("#translation-island")).toBeHidden();
  await moveCursor(page, { x: 100, y: 180 });
  await page.clock.runFor(800);
  await hover("#settings-button");
  await expect(tooltip).toHaveText("Subtitle style");
  await expect(tooltip).toBeVisible();
  await page.evaluate(() => window.overlayTest.emit("overlay-visibility", false));
  await page.clock.runFor(500);
  await expect(tooltip).toBeHidden();
});
