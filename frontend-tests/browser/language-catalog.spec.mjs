import { expect } from "@playwright/test";
import { openOverlay, test } from "./overlay-fixture.mjs";
import { subtitleCatalog } from "../subtitle-catalog.ts";

test("Home shows the stored pair during a catalog failure and resolves it on refresh", async ({
  page,
}) => {
  const pair = { sourceLanguage: "zh-Hant", targetLanguage: "en" };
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
  const picker = page.getByRole("button", { name: "Translation languages" });
  await expect(picker).toContainText("zh-Hant");
  const failure = page.waitForResponse(
    (response) => response.url().endsWith("/api/subtitle-languages") && response.status() === 503,
  );
  release();
  await failure;
  await expect(picker).toContainText("en");
  fail = false;
  await page.evaluate(() => document.querySelector("meowcal-app").controller.refresh());
  await expect(picker).toContainText("Traditional Chinese");
  await expect(picker).toContainText("English");
  await picker.click();
  await expect(
    page
      .getByRole("radiogroup", { name: "Original subtitles" })
      .getByRole("radio", { name: "Traditional Chinese" }),
  ).toBeChecked();
  await expect(
    page
      .getByRole("radiogroup", { name: "Translate into" })
      .getByRole("radio", { name: "English" }),
  ).toBeChecked();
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
  await page.locator("#island-pair").click();
}

test("the island recognizes mixed tags and swaps using the released values", async ({ page }) => {
  await openMixedPair(page);
  const from = page.getByRole("radiogroup", { name: "From" });
  await expect(from.getByRole("radio", { name: "Traditional Chinese" })).toBeChecked();
  await from.getByRole("radio", { name: "English" }).check();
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
  await page.getByRole("radiogroup", { name: "To" }).getByRole("radio", { name: "German" }).check();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.overlayTest.calls.find((c) => c.command === "change_translation_languages")?.args,
      ),
    )
    .toEqual({ sessionId: 2, sourceLanguage: "zh-TW", targetLanguage: "de-DE" });
});

test("Home offers Indonesian only as a target and prevents an unreadable swap", async ({
  page,
}) => {
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { sourceLanguage: "en", targetLanguage: "id" } }),
  );
  await page.goto("/");
  await page.getByRole("button", { name: "Translation languages" }).click();
  const from = page.getByRole("radiogroup", { name: "Original subtitles" });
  const to = page.getByRole("radiogroup", { name: "Translate into" });
  await expect(from.getByRole("radio")).toHaveCount(8);
  await expect(to.getByRole("radio")).toHaveCount(38);
  await expect(to.getByRole("radio", { name: "Indonesian" })).toBeChecked();
  await expect(page.getByRole("button", { name: "Swap languages" })).toBeDisabled();
});
