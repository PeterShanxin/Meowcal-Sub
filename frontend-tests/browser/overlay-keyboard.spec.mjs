import { expect } from "@playwright/test";
import { clickThrough, moveCursor, openOverlay, test } from "./overlay-fixture.mjs";

const select = (page) =>
  page.evaluate(() => window.overlayTest.emit("translation-shortcut-invoked", "focus"));
const returns = (page) =>
  page.evaluate(
    () => window.overlayTest.events.filter((e) => e.name === "overlay-return-focus").length,
  );

test("select shortcut reaches the island during translation with the pointer outside", async ({
  page,
}) => {
  await page.clock.install();
  await openOverlay(page, undefined, "zh-CN");
  await page.mouse.move(900, 450);
  await moveCursor(page, { x: 900, y: 450 });
  await page.evaluate(() => window.overlayTest.line(1, 320, undefined, 1, "我们到了。"));
  await page.clock.runFor(5500);
  await expect.poll(() => clickThrough(page)).toBe(true);
  await expect(page.locator("#capture-frames")).toHaveClass(/faded/);
  await select(page);
  await expect(page.locator("#translation-island button:focus")).toBeVisible();
  await page.clock.runFor(5100);
  await expect.poll(() => clickThrough(page)).toBe(true);
  for (const id of [
    "island-pair .language-source",
    "island-pair .language-swap",
    "island-pair .language-target",
    "island-add-area",
    "settings-button",
    "exit-translation-button",
  ]) {
    const button = page.locator("#" + id);
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("outline-style", "solid");
    if (id === "island-add-area") {
      await page.keyboard.press("Enter");
      await expect(page.locator("#area-draw")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.locator("#area-draw")).toBeHidden();
      expect(await returns(page)).toBe(0);
    }
    if (
      id.includes("language-source") ||
      id.includes("language-target") ||
      id === "settings-button"
    ) {
      await page.keyboard.press("Enter");
      await expect(page.getByRole(id === "settings-button" ? "dialog" : "listbox")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(button).toBeFocused();
      expect(await returns(page)).toBe(0);
    }
    await page.keyboard.press("Tab");
  }
  const plate = page.locator(".subtitle-container");
  await expect(plate).toBeFocused();
  await expect(plate.locator(".plate-card")).not.toHaveCSS("box-shadow", "none");
  const before = await plate.boundingBox();
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await plate.boundingBox()).x).toBe(before.x + 8);
  await page.keyboard.press("Escape");
  await expect(plate).not.toBeFocused();
  expect(await returns(page)).toBe(1);
});

test("a screen-sized area keeps the island and the plate within keyboard reach", async ({
  page,
}) => {
  await openOverlay(page, { x: 0, y: 0, ...page.viewportSize() });
  await page.evaluate(() => window.overlayTest.line());
  const plate = page.locator(".subtitle-container.visible");
  await expect(plate).toBeVisible();
  const pair = page.locator("#island-pair");
  await expect(pair).toBeVisible();
  await select(page);
  await expect(pair.locator(".language-source")).toBeFocused();
  for (const id of [
    "island-pair .language-swap",
    "island-pair .language-target",
    "island-add-area",
    "settings-button",
    "exit-translation-button",
  ]) {
    await page.keyboard.press("Tab");
    await expect(page.locator("#" + id)).toBeFocused();
  }
  await page.keyboard.press("Tab");
  await expect(plate).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect
    .poll(() => page.evaluate(() => window.overlayTest.areaEdits()))
    .toContainEqual(expect.objectContaining({ kind: "pin" }));
  await page.evaluate(() =>
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 2,
      areaId: 1,
      displayState: "noSubtitleText",
      translated: "",
      timestamp: Date.now(),
    }),
  );
  await expect(page.locator("#translation-island button:focus")).toBeVisible();
  expect(await returns(page)).toBe(0);
});

test("the player gets the focus back only after Escape is released", async ({ page }) => {
  await openOverlay(page);
  await page.evaluate(() => window.overlayTest.line());
  await select(page);
  await page.keyboard.down("Escape");
  await page.keyboard.down("Escape");
  expect(await returns(page)).toBe(0);
  await page.keyboard.up("Escape");
  await expect.poll(() => returns(page)).toBe(1);
  await page.keyboard.press("Escape");
  expect(await returns(page)).toBe(1);
});

test("Tab reaches both plates and switching away cancels the return", async ({ page }) => {
  await openOverlay(page, [
    { x: 100, y: 140, width: 350, height: 70 },
    { x: 200, y: 420, width: 350, height: 70 },
  ]);
  await page.evaluate(() => {
    window.overlayTest.line();
    window.overlayTest.line(2, 300, undefined, 2);
  });
  await expect(page.locator("#island-pair")).toBeVisible();
  await select(page);
  for (const selector of [
    "#island-pair .language-swap",
    "#island-pair .language-target",
    "#island-add-area",
    "#island-areas",
    "#settings-button",
    "#exit-translation-button",
    '[data-plate="1"]',
    '[data-plate="1"] .plate-merge',
    '[data-plate="2"]',
    '[data-plate="2"] .plate-merge',
    "#island-pair .language-source",
  ]) {
    await page.keyboard.press("Tab");
    await expect(page.locator(selector)).toBeFocused();
  }
  await page.evaluate(() => window.overlayTest.emit("overlay-focus-lost"));
  await page.keyboard.press("Escape");
  expect(await returns(page)).toBe(0);
});

test("preparation offers Cancel and exit gives focus back once", async ({ page }) => {
  await openOverlay(page, undefined, "en", true, false);
  await page.evaluate(() => window.overlayTest.emit("overlay-preparing", { requestId: "warm" }));
  await select(page);
  await expect(page.locator("#island-cancel")).toBeFocused();
  await page.evaluate(() => window.overlayTest.start(1, "warm"));
  // Cancel is gone, so the focus moves to the first control: the languages work at once.
  await expect(page.locator("#island-pair .language-source")).toBeFocused();
  for (const selector of [
    "#island-pair .language-swap",
    "#island-pair .language-target",
    "#island-add-area",
    "#settings-button",
    "#exit-translation-button",
  ]) {
    await page.keyboard.press("Tab");
    await expect(page.locator(selector)).toBeFocused();
  }
  await page.keyboard.press("Enter");
  await expect(page.locator("#exit-translation-button")).toBeDisabled();
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-visibility", false);
    window.overlayTest.pendingExit();
  });
  await page.keyboard.press("Escape");
  expect(await returns(page)).toBe(1);
});
