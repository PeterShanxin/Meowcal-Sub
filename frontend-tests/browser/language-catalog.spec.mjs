import { expect } from "@playwright/test";
import { openOverlay, test } from "./overlay-fixture.mjs";
import { subtitleCatalog } from "../subtitle-catalog.ts";

test("Home shows the stored pair during a catalog failure and resolves it on refresh", async ({
  page,
}) => {
  const pair = { sourceLanguage: "zh-Hant", targetLanguage: "en", findSubtitles: false };
  let writes = 0;
  let fail = true;
  let release;
  const waiting = new Promise((done) => {
    release = done;
  });
  await page.route("**/api/settings", (route) => {
    if (route.request().method() === "POST") writes++;
    return route.fulfill({ json: pair });
  });
  await page.route("**/api/subtitle-languages", async (route) => {
    await waiting;
    return fail
      ? route.fulfill({ status: 503, body: "CORE_NOT_REGISTERED" })
      : route.fulfill({ json: subtitleCatalog });
  });
  await page.goto("/");
  const source = page.getByRole("button", { name: /^Original subtitles/ });
  const target = page.getByRole("button", { name: /^Translate into/ });
  await expect(source).toContainText("zh-Hant");
  const failure = page.waitForResponse(
    (response) => response.url().endsWith("/api/subtitle-languages") && response.status() === 503,
  );
  release();
  await failure;
  await expect(target).toContainText("en");
  fail = false;
  await page.evaluate(() => document.querySelector("meowcal-app").controller.refresh());
  await expect(source).toContainText("Traditional Chinese");
  await expect(target).toContainText("English");
  await source.click();
  await expect(
    page.getByRole("option", { name: "Traditional Chinese", selected: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await target.click();
  await expect(page.getByRole("option", { name: "English", selected: true })).toBeVisible();
  expect(writes).toBe(0);
});

async function openMixedPair(page) {
  await openOverlay(page);
  await page.evaluate(() =>
    window.overlayTest.emit("overlay-session-started", {
      sessionId: 2,
      sourceLanguage: "zh-Hant",
      targetLanguage: "en",
      ocrEngine: "ppOcrV6",
    }),
  );
  await expect(page.locator("#island-pair")).toBeVisible();
}

test("the island recognizes mixed tags and swaps using the released values", async ({ page }) => {
  await openMixedPair(page);
  await page.getByRole("button", { name: /^From / }).click();
  await expect(
    page.getByRole("option", { name: "Traditional Chinese", selected: true }),
  ).toBeVisible();
  await page.getByRole("option", { name: "English", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.overlayTest.calls
          .filter((c) => c.command === "change_translation_languages")
          .map((c) => c.args),
      ),
    )
    .toEqual([{ sessionId: 2, sourceLanguage: "en-US", targetLanguage: "zh-TW" }]);
});

test("changing only the island target writes two values v0.15.0 can read", async ({ page }) => {
  await openMixedPair(page);
  await page.getByRole("button", { name: /^To / }).click();
  await page.getByRole("option", { name: "German" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.overlayTest.calls.find((c) => c.command === "change_translation_languages")?.args,
      ),
    )
    .toEqual({ sessionId: 2, sourceLanguage: "zh-TW", targetLanguage: "de-DE" });
});
