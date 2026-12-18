import { expect } from "@playwright/test";
import { openOverlay, test } from "./overlay-fixture.mjs";

// Where the backend has pinned the only plate, or null.
const readPin = (page) =>
  page.evaluate(() => window.overlayTest.snapshot.pins.find((pin) => pin.plate === 1) ?? null);
async function drag(page, dx = 82, dy = -48) {
  const rect = await page.locator(".subtitle-container").boundingBox();
  const x = rect.x + 42,
    y = rect.y + 15;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => readPin(page)).toBeTruthy();
}
async function buttonReset(page) {
  await drag(page, 100, 70);
  await page.locator(".subtitle-container").hover();
  await page.locator(".plate-reset").click();
  await expect.poll(() => readPin(page)).toBeNull();
}
// A recovery reload keeps the WebView's sessionStorage; a new app run starts without it.
async function reopen(page, { newRun = true } = {}) {
  if (newRun) await page.evaluate(() => sessionStorage.clear());
  await page.reload();
  await expect(page.locator(".capture-frame").first()).toHaveAttribute("style", /width/);
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-visibility", true);
    window.overlayTest.start();
  });
}

test("plate persists independently of capture geometry and restores after reopening", async ({
  page,
}) => {
  await openOverlay(page);
  await drag(page);
  const pin = await readPin(page);
  expect(pin.y).toBe(242); // Inside the capture area on an excluded window.
  // Moving a plate sends a pin and never changes the area.
  expect(await page.evaluate(() => window.overlayTest.areaEdits().map((e) => e.kind))).toEqual([
    "pin",
  ]);
  await page.evaluate(() =>
    window.overlayTest.moveArea(1, { x: 40, y: 80, width: 420, height: 90 }),
  );
  const rect = await page.locator(".subtitle-container").boundingBox();
  expect(rect).toMatchObject({ x: pin.x, y: pin.y, width: 420 });
  await page.reload();
  await expect(page.locator(".capture-frame").first()).toHaveAttribute("style", /width/);
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-visibility", true);
    window.overlayTest.start();
  });
  await expect(page.locator(".subtitle-container")).toHaveCSS("top", pin.y + "px");
  await expect(page.locator(".subtitle-container")).toHaveCSS("left", pin.x + "px");
});

test("top-right reset offers two tips, including keyboard activation", async ({ page }) => {
  await openOverlay(page);
  const plate = page.locator(".subtitle-container");
  const reset = page.getByRole("button", {
    name: "Reset subtitle position (or double-click the subtitles)",
  });
  for (let n = 1; n <= 3; n++) {
    await drag(page, 100, 65);
    await plate.hover();
    const p = await plate.boundingBox(),
      r = await reset.boundingBox();
    expect(r.y - p.y).toBe(4);
    expect(p.x + p.width - r.x - r.width).toBe(4);
    expect(r.width).toBe(28);
    if (n === 2) {
      await reset.focus();
      await page.keyboard.press("Enter");
    } else await reset.click();
    await expect.poll(() => readPin(page)).toBeNull();
    await expect(plate).toHaveCSS("top", "290px");
    if (n < 3) {
      await expect(page.locator("#plate-tip")).toBeVisible();
      await expect(page.locator("#plate-tip")).toBeHidden({ timeout: 4500 });
    } else await expect(page.locator("#plate-tip")).toBeHidden();
  }
  // A new session in the same app run keeps the spent tips.
  await page.evaluate(() => window.overlayTest.emit("overlay-visibility", false));
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-visibility", true);
    window.overlayTest.start();
  });
  await buttonReset(page);
  await expect(page.locator("#plate-tip")).toBeHidden();
  // So does the overlay's recovery reload.
  await reopen(page, { newRun: false });
  await buttonReset(page);
  await expect(page.locator("#plate-tip")).toBeHidden();
  // A new app run offers them again.
  await reopen(page);
  await buttonReset(page);
  await expect(page.locator("#plate-tip")).toBeVisible();
});

test("double-click teaches reset and small pointer movement leaves the pin alone", async ({
  page,
}) => {
  await openOverlay(page);
  const plate = page.locator(".subtitle-container");
  await page.mouse.move(152, 307);
  await page.mouse.down();
  await page.mouse.move(154, 308);
  await page.mouse.up();
  await plate.dblclick();
  expect(await readPin(page)).toBeNull();
  await drag(page, 90, 60);
  await plate.dblclick();
  await expect.poll(() => readPin(page)).toBeNull();
  await expect(plate).toHaveCSS("top", "290px");
  await buttonReset(page);
  await expect(page.locator("#plate-tip")).toBeHidden();
  // The double-click is not remembered across runs, so a user who forgot it is reminded.
  await reopen(page);
  await buttonReset(page);
  await expect(page.locator("#plate-tip")).toBeVisible();
});

test("an unprotected window keeps dragged and restored subtitles outside the crop", async ({
  page,
}) => {
  await openOverlay(page, undefined, "en", false);
  await drag(page);
  const plate = page.locator(".subtitle-container");
  const pin = await readPin(page);
  expect(pin.y).toBe(286);
  const crop = { x: 100, y: 230, width: 350, height: 100 };
  await page.evaluate((region) => window.overlayTest.moveArea(1, region), crop);
  await expect(plate).toHaveCSS("top", "336px");
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-visibility", false);
    window.overlayTest.emit("overlay-visibility", true);
  });
  await expect(plate).toBeVisible();
  await expect(plate).toHaveCSS("top", "336px");
  expect(await readPin(page)).toEqual(pin);
});

test("fallback clears the committed crop while a capture-frame drag previews a new one", async ({
  page,
}) => {
  await openOverlay(page, undefined, "en", false);
  await drag(page, 0, -218);
  const plate = page.locator(".subtitle-container");
  await expect(plate).toHaveCSS("top", "72px");
  const frame = page.locator(".capture-frame");
  await page.mouse.move(125, 181);
  await page.mouse.down();
  await page.mouse.move(125, 35);
  await expect(frame).toHaveCSS("top", "34px");
  // Below the preview would put the wide plate back inside the committed crop.
  await expect(plate).toHaveCSS("left", "456px");
  await page.mouse.up();
  await expect(plate).toHaveCSS("top", "140px");
  await expect(plate).toHaveCSS("left", "100px");
});

test("clearing the current line during pointer capture keeps the plate where it was dragged", async ({
  page,
}) => {
  await openOverlay(page);
  const update = (id, translated) =>
    page.evaluate(
      ({ id, translated }) =>
        window.overlayTest.emit("translation-update", {
          sessionId: 1,
          captureId: id,
          displayState: translated ? "translated" : "noSubtitleText",
          backendUsed: "local_engine",
          timestamp: Date.now(),
          translated,
        }),
      { id, translated },
    );
  await update(1, "A subtitle");
  await page.mouse.move(150, 308);
  await page.mouse.down();
  await page.mouse.move(200, 345);
  await update(2, "");
  await page.locator("#capture-frames").evaluate((f) => f.classList.add("faded"));
  await expect(page.locator(".subtitle-container")).toHaveClass(/visible/);
  await expect(page.locator(".plate-placeholder")).toBeVisible();
  await expect(page.locator(".subtitle-container")).toHaveCSS("left", "150px");
  await page.mouse.up();
  await expect.poll(async () => (await readPin(page))?.x).toBe(150);
});

test("browser preview refuses a native plate edit without posting a settings snapshot", async ({
  page,
}) => {
  let posted = false;
  await page.route("**/api/settings", async (route) => {
    posted ||= route.request().method() === "POST";
    await route.fulfill({ json: {} });
  });
  await page.goto("/");
  const outcome = await page.evaluate(async () => {
    try {
      await window.TauriBridge.invoke("save_settings", { overlayEdit: { kind: "plate" } });
      return "saved";
    } catch (err) {
      return err.message;
    }
  });
  expect(outcome).toContain("require the Windows app");
  expect(posted).toBe(false);
});

test("a reduced-motion reset keeps a gap visible and places its static tip above a low plate", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 900, height: 720 });
  await openOverlay(page, { x: 120, y: 560, width: 350, height: 80 });
  await drag(page, 60, -240);
  const plate = page.locator(".subtitle-container");
  await plate.hover();
  await page.locator(".plate-reset").click();
  await expect(plate).toHaveCSS("top", "650px");
  await expect(plate).toHaveCSS("transition-duration", "0s");
  const tip = page.locator("#plate-tip");
  await expect(tip).toBeVisible();
  await expect(tip.locator("path")).toHaveCSS("animation-name", "none");
  const rect = await tip.boundingBox();
  expect(rect.y + rect.height).toBeLessThanOrEqual(650);
  await page.mouse.move(880, 20);
  await page.evaluate(() => {
    window.overlayTest.cursor = { x: 880, y: 20 };
    document.getElementById("capture-frames").classList.add("faded");
  });
  await expect(plate).toHaveClass(/visible/);
  await expect(plate).toHaveClass(/hidden/, { timeout: 3200 });
  await expect(tip).toBeHidden();
});

test("Stop preserves the visible subtitle until the fade finishes", async ({ page }) => {
  await openOverlay(page);
  const during = await page.evaluate(() => {
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 1,
      translated: "Last line",
    });
    window.overlayTest.emit("overlay-visibility", false);
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 2,
      translated: "Late line",
    });
    const p = document.querySelector(".subtitle-container");
    return [
      document.getElementById("subtitle-plates").classList.contains("exiting"),
      p.classList.contains("visible"),
      document.querySelector(".subtitle-text").textContent,
    ];
  });
  expect(during).toEqual([true, true, "Last line"]);
  await expect(page.locator(".subtitle-container")).toHaveClass(/hidden/);
});

test("hovered corner reset leaves every subtitle glyph clear of its hit target", async ({
  page,
}) => {
  await openOverlay(page);
  await drag(page, 150, 85);
  await page.evaluate(() =>
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 1,
      areaId: 1,
      translated: "That's where we meet.",
    }),
  );
  await page.locator(".subtitle-container").hover();
  await expect(page.locator(".plate-reset")).toHaveCSS("opacity", "1");
  const clearance = await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector(".subtitle-text"));
    const button = document.querySelector(".plate-reset").getBoundingClientRect();
    return Math.min(...Array.from(range.getClientRects(), (r) => button.left - r.right));
  });
  expect(clearance).toBeGreaterThanOrEqual(4);
});

test("arrow keys move the focused plate with the drag rules and save one pin", async ({ page }) => {
  await openOverlay(page);
  const plate = page.locator(".subtitle-container");
  await expect(plate).toHaveAttribute("aria-label", /arrow keys/);
  const before = await plate.boundingBox();
  await plate.focus();
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("Shift+ArrowUp");
  await page.keyboard.press("ArrowRight");
  await expect
    .poll(() => readPin(page))
    .toMatchObject({
      x: before.x + 8,
      y: before.y - 80,
    });
  const after = await plate.boundingBox();
  expect(after).toMatchObject({ x: before.x + 8, y: before.y - 80 });
  await plate.dblclick();
  await expect.poll(() => readPin(page)).toBeNull();
});

test("a visible session notice moves out of the way of a dragged plate", async ({ page }) => {
  await openOverlay(page);
  const status = page.locator("#translation-island");
  // A shown line keeps the plate's size fixed, so only its position changes.
  await page.evaluate(() => {
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 1,
      displayState: "translated",
      backendUsed: "local_engine",
      timestamp: Date.now(),
      translated: "A subtitle",
    });
    window.overlayTest.emit("capture-status", { isError: true });
  });
  await expect(status).toContainText("Translation is interrupted.");
  const target = await status.boundingBox();
  const rect = await page.locator(".subtitle-container").boundingBox();
  // Checked mid-drag: on release the pinned hover padding resizes the plate,
  // which would reposition the notice through its ResizeObserver anyway.
  await page.mouse.move(rect.x + 42, rect.y + 15);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
  const overlaps = async () => {
    const a = await status.boundingBox();
    const b = await page.locator(".subtitle-container").boundingBox();
    return (
      a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
    );
  };
  await expect.poll(overlaps).toBe(false);
  await page.mouse.up();
});

for (const captureExcluded of [true, false]) {
  test(`near-full crop uses a visible in-region plate only when exclusion succeeded (${captureExcluded})`, async ({
    page,
  }) => {
    const { width, height } = page.viewportSize();
    const region = { x: 8, y: 8, width: width - 16, height: height - 16 };
    await openOverlay(page, region, "en", captureExcluded);
    await page.evaluate(() => window.overlayTest.line());
    const plate = page.locator(".subtitle-container");
    if (!captureExcluded) {
      await expect(plate).toBeHidden();
      return;
    }
    await expect(plate).toBeInViewport({ ratio: 1 });
    await expect(plate).toContainText("A subtitle");
    const bounds = await plate.boundingBox();
    expect(bounds.y).toBeGreaterThan(region.y + region.height / 2);
    expect(bounds.y + bounds.height).toBeLessThan(region.y + region.height);
  });
}
