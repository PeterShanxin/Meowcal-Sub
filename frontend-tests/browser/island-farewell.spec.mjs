import { expect } from "@playwright/test";
import { openOverlay, test } from "./overlay-fixture.mjs";

// src-tauri/src/overlay/preparation.rs OVERLAY_FAREWELL_GRACE: native hides the
// overlay window this long after the fold, so the goodbye must be over by then.
const FAREWELL_GRACE_MS = 3500;

const exitCalls = (page) =>
  page.evaluate(() =>
    window.overlayTest.calls.filter((call) => call.command === "exit_translation"),
  );

// Resolves with the shape the island passes through and how long it took to hide.
function foldAndWatch(page) {
  return page.evaluate(
    () =>
      new Promise((resolve) => {
        const island = document.getElementById("translation-island");
        const start = performance.now();
        let round = false;
        let farewell = false;
        (function sample() {
          const { width, height } = island.getBoundingClientRect();
          farewell ||= !document.querySelector(".island-farewell").hidden;
          round ||= farewell && height > 0 && Math.abs(width - height) < 1;
          if (!island.hidden) requestAnimationFrame(sample);
          else resolve({ farewell, round, ms: performance.now() - start });
        })();
        window.overlayTest.emit("overlay-visibility", false);
      }),
  );
}

test("exit says goodbye in place, rolls into a ball, and hides before native does", async ({
  page,
}) => {
  await openOverlay(page);
  await page.getByRole("button", { name: "Exit translation", exact: true }).click();
  expect((await exitCalls(page)).map((call) => call.args)).toEqual([{ returnHome: false }]);

  const watching = foldAndWatch(page);
  await expect(page.getByRole("status").filter({ hasText: "Translation stopped." })).toHaveText(
    "Translation stopped. Meowcal Sub is still running.",
  );
  const { farewell, round, ms } = await watching;
  expect(farewell).toBe(true);
  expect(round).toBe(true);
  expect(ms).toBeLessThan(FAREWELL_GRACE_MS);
});

test("a session that opens during the goodbye gets its controls back", async ({ page }) => {
  await openOverlay(page);
  const exit = page.getByRole("button", { name: "Exit translation", exact: true });
  await exit.click();
  await page.evaluate(() => window.overlayTest.emit("overlay-visibility", false));
  await expect(page.locator(".island-farewell")).toBeVisible();
  const hiddenAfterRestart = await page.evaluate(async () => {
    const island = document.getElementById("translation-island");
    window.overlayTest.pendingExit();
    window.overlayTest.emit("overlay-visibility", true);
    window.overlayTest.start(2);
    // Anything from the stopped goodbye that lands after this point is stale.
    let hidden = 0;
    new MutationObserver((records) => {
      hidden += records.filter((record) => record.oldValue === null).length;
    }).observe(island, { attributeFilter: ["hidden"], attributeOldValue: true });
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return hidden;
  });
  expect(hiddenAfterRestart).toBe(0);
  await expect(page.locator(".island-farewell")).toBeHidden();
  await page.locator("#capture-frame").hover({ position: { x: 20, y: 10 } });
  await expect(exit).toBeEnabled();
});

test("the goodbye is placed for its own width beside a capture at the screen edge", async ({
  page,
}) => {
  await openOverlay(page, { x: 8, y: 300, width: 100, height: 80 });
  await page.getByRole("button", { name: "Exit translation", exact: true }).click();
  await page.evaluate(() => window.overlayTest.emit("overlay-visibility", false));
  const note = page.getByRole("status").filter({ hasText: "Translation stopped." });
  await expect(note).toBeVisible();
  await page.waitForTimeout(900); // the spring has settled and the goodbye is holding
  const fit = await page.evaluate(() => {
    const island = document.getElementById("translation-island").getBoundingClientRect();
    const text = document.querySelector(".island-farewell").getBoundingClientRect();
    return {
      inside: text.left >= island.left && text.right <= island.right,
      onScreen: island.left >= 0 && island.right <= innerWidth,
    };
  });
  expect(fit).toEqual({ inside: true, onScreen: true });
});

test("reduced motion folds the island without a goodbye", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openOverlay(page);
  await page.getByRole("button", { name: "Exit translation", exact: true }).click();
  const { farewell } = await foldAndWatch(page);
  expect(farewell).toBe(false);
});

test("Exit to Home after a failure skips the goodbye and asks for Home", async ({ page }) => {
  await openOverlay(page);
  await page.evaluate(() =>
    window.overlayTest.emit("translation-interrupted", { sessionId: window.overlayTest.sessionId }),
  );
  await page.getByRole("button", { name: "Exit to Home" }).click();
  expect((await exitCalls(page)).map((call) => call.args)).toEqual([{ returnHome: true }]);
  const { farewell } = await foldAndWatch(page);
  expect(farewell).toBe(false);
});
