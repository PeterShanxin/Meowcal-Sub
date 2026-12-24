import { expect } from "@playwright/test";
import { openOverlay, test } from "./overlay-fixture.mjs";

for (const [position, y] of Object.entries({ top: 12, middle: 330, bottom: 648 })) {
  for (const fontSize of [20, 28, 48]) {
    test(`no empty plate flashes at the ${position} with ${fontSize}px subtitles`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      await openOverlay(page, { x: 360, y, width: 560, height: 60 });
      await page.evaluate((fontSize) => {
        window.overlayTest.emit("overlay-settings-updated", { fontSize });
        window.overlayTest.line(1);
      }, fontSize);
      const plate = page.locator(".subtitle-container");
      const card = plate.locator(".plate-card");
      await expect(plate.locator(".subtitle-text")).toHaveCSS("font-size", fontSize + "px");
      await expect(plate).toHaveCSS("opacity", "1");
      const first = await card.boundingBox();

      // Read in the same frame. Waiting for the fade to finish misses the empty card.
      const opacity = await plate.evaluate((element) => {
        window.overlayTest.emit("translation-update", {
          sessionId: 1,
          areaId: 1,
          captureId: 2,
          displayState: "noSubtitleText",
          translated: "",
          timestamp: Date.now(),
        });
        window.overlayTest.emit("subtitle-activity", {
          sessionId: 1,
          captureId: 3,
          state: "waiting",
        });
        return getComputedStyle(element).opacity;
      });
      expect(opacity).toBe("0");
      await expect(page.locator(".island-face:not([inert])")).toContainText(
        "Waiting for subtitles",
      );
      await page.evaluate(() => {
        window.overlayTest.emit("subtitle-activity", {
          sessionId: 1,
          captureId: 4,
          state: "active",
        });
        window.overlayTest.line(5);
      });
      await expect(plate).toHaveCSS("opacity", "1");
      expect(await card.boundingBox()).toEqual(first);
      const edge = (box) => (position === "bottom" ? box.y + box.height : box.y);
      for (const [id, text] of [
        [
          6,
          "The little red boat will cross the quiet bay before the lighthouse goes dark tonight.",
        ],
        [7, "Go"],
      ]) {
        await page.evaluate(
          ([id, text]) => window.overlayTest.line(id, 400, undefined, 1, text),
          [id, text],
        );
        await expect(plate.locator(".subtitle-text")).toHaveText(text);
        expect(edge(await card.boundingBox())).toBe(edge(first));
      }
    });
  }
}
