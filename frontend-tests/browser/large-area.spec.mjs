import { expect } from "@playwright/test";
import { clickThrough, moveCursor, openOverlay, test } from "./overlay-fixture.mjs";

for (const scale of [1, 1.25, 1.5, 2]) {
  test.describe(`Large areas at ${scale}x`, () => {
    const width = Math.floor(1024 / scale);
    const height = Math.floor(768 / scale);
    test.use({ viewport: { width, height }, deviceScaleFactor: scale, reducedMotion: "reduce" });

    test("full-screen controls stay clickable and follow the available space", async ({ page }) => {
      await page.clock.install();
      await openOverlay(page, { x: 0, y: 0, width, height });
      const island = page.locator("#translation-island");
      await expect(island).toBeInViewport({ ratio: 1 });
      await page.evaluate(() => window.overlayTest.line());
      await page.clock.runFor(2600);
      const card = page.locator(".plate-card");
      await expect(card).toBeVisible();
      const checkCorner = async (right) => {
        const box = await island.boundingBox();
        expect(box.x + box.width).toBe(right - 36);
        expect(box.y).toBe(14);
        expect(box.y + box.height).toBeLessThanOrEqual((await card.boundingBox()).y);
      };
      await checkCorner(width);
      const style = page.locator("#settings-button");
      const box = await style.boundingBox();
      await moveCursor(page, { x: box.x + 16, y: box.y + 16 });
      await page.clock.runFor(300);
      expect(await clickThrough(page)).toBe(false);
      await style.click();
      await expect(page.locator("#island-font-size")).toBeInViewport({ ratio: 1 });
      await checkCorner(width);
      await page.keyboard.press("Escape");
      await page.evaluate(() =>
        window.overlayTest.setAreas(
          [{ id: 1, x: 0, y: 0, width: innerWidth, height: innerHeight }],
          [{ plate: 1, x: 0, y: 12 }],
        ),
      );
      await page.clock.runFor(200);
      const pinned = await card.boundingBox();
      expect(pinned.y).toBeLessThan(30);
      expect((await island.boundingBox()).y).toBeGreaterThanOrEqual(pinned.y + pinned.height);
      await page.setViewportSize({ width: width - 20, height });
      await page.clock.runFor(100);
      await expect(island).toBeInViewport({ ratio: 1 });
      await page.evaluate(() =>
        window.overlayTest.setAreas([
          { id: 1, x: 0, y: innerHeight - 100, width: innerWidth, height: 100 },
        ]),
      );
      await page.clock.runFor(100);
      const outside = await island.boundingBox();
      expect(outside.y + outside.height).toBeLessThan(height - 100);
      await page.locator("#exit-translation-button").click();
      await expect(page.locator("#exit-translation-button")).toBeDisabled();
    });
  });
}
