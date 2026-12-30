import { expect, test } from "@playwright/test";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";

/** `family`: Classic offers automatic finding as a line of text, the newer themes in a menu. */
async function openHome(page, seen = [], family = "classic") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/ocr/languages", (route) =>
    route.fulfill({ json: ["zh-Hans-CN", "en-US"] }),
  );
  await page.route("**/api/engine/status", (route) => route.fulfill({ json: { phase: "ready" } }));
  await page.route("**/api/settings", (route) =>
    route.fulfill({
      json: {
        ...defaultSettings,
        appearance: { ...defaultSettings.appearance, family, origin: "chosen" },
      },
    }),
  );
  await page.addInitScript((keys) => {
    if (sessionStorage.getItem("tour-test-seeded")) return;
    sessionStorage.setItem("tour-test-seeded", "1");
    localStorage.setItem("meowcal.setupAcknowledged", "true");
    for (const key of keys) localStorage.setItem(key, "1");
  }, seen);
  await page.goto("/");
}

const areas = "meowcal.featureTour.subtitleAreas.v1";
const finding = "meowcal.featureTour.findSubtitles.v1";
const tourOf = (page) => page.locator("dialog.feature-tour");
const tryFinding = (page) => page.getByRole("button", { name: "Try automatic finding (Beta)" });
const findingSwitch = (page) => page.getByRole("switch", { name: /^Find subtitles automatically/ });

const emit = (page, name, payload) =>
  page.evaluate(([event, body]) => window.TauriBridge.event.emit(event, body), [name, payload]);
/** A session that is still running and has shown its first translated line. */
async function translateOneLine(page) {
  await expect(tryFinding(page)).toBeVisible();
  await emit(page, "overlay-session-started", {
    sessionId: 1,
    sourceLanguage: "en-US",
    targetLanguage: "zh-CN",
    recognition: {
      profile: "automatic",
      choiceOrigin: "unknown",
      reader: "embedded",
      reason: "packMissing",
    },
  });
  await emit(page, "translation-update", { sessionId: 1, displayState: "translated" });
}
const stopTranslating = (page, returnHome = true) =>
  emit(page, "translation-exited", { returnHome });
async function endTranslatedSession(page) {
  await translateOneLine(page);
  await stopTranslating(page);
}

test("Home opens without a tour before the first translation", async ({ page }) => {
  await openHome(page);
  await expect(tryFinding(page)).toBeVisible();
  await expect(tourOf(page)).toBeHidden();
});

test("after a translated session the two tours follow each other, once", async ({ page }) => {
  await openHome(page);
  await endTranslatedSession(page);
  const tour = tourOf(page);
  await expect(tour.getByRole("heading")).toHaveText("Subtitles in two places? Add an area");
  await expect(tour.getByRole("button", { name: "Next" })).toBeFocused();
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour.getByRole("heading")).toContainText("Let Meowcal find the subtitles");
  await expect(tour.getByRole("button", { name: "Next" })).toBeFocused();
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour).toBeHidden();
  await expect(tryFinding(page)).toBeVisible();

  await page.reload();
  await expect(tryFinding(page)).toBeVisible();
  await expect(tour).toBeHidden();
});

const headings = {
  areas: "Subtitles in two places? Add an area",
  finding: /Let Meowcal find the subtitles/,
};

test("an app closed while it still translates shows both tours at the next start", async ({
  page,
}) => {
  await openHome(page);
  await translateOneLine(page);
  const tour = tourOf(page);
  await expect(tour).toBeHidden();
  await page.reload();
  await expect(tour.getByRole("heading")).toHaveText(headings.areas);
  await page.keyboard.press("Escape");
  await expect(tour.getByRole("heading")).toHaveText(headings.finding);
});

test("an app closed before it returned to Home shows both tours at the next start", async ({
  page,
}) => {
  await openHome(page);
  await translateOneLine(page);
  await page.evaluate(() => document.querySelector("meowcal-app").controller.setScreen("settings"));
  await stopTranslating(page, false);
  const tour = tourOf(page);
  await expect(tour).toBeHidden();
  await page.reload();
  await expect(tour.getByRole("heading")).toHaveText(headings.areas);
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour.getByRole("heading")).toHaveText(headings.finding);
});

test("an app closed between the two tours shows only the second at the next start", async ({
  page,
}) => {
  await openHome(page);
  await endTranslatedSession(page);
  const tour = tourOf(page);
  await expect(tour.getByRole("heading")).toHaveText(headings.areas);
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour.getByRole("heading")).toHaveText(headings.finding);
  await page.reload();
  await expect(tour.getByRole("heading")).toHaveText(headings.finding);
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour).toBeHidden();
  await page.reload();
  await expect(tryFinding(page)).toBeVisible();
  await expect(tour).toBeHidden();
});

test("the finding tour opened from Home does not come back after a translation", async ({
  page,
}) => {
  await openHome(page, [finding]);
  await endTranslatedSession(page);
  const tour = tourOf(page);
  await expect(tour.getByRole("heading")).toHaveText("Subtitles in two places? Add an area");
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour).toBeHidden();
});

test("someone who saw both tours in an earlier version sees neither again", async ({ page }) => {
  await openHome(page, [areas, finding]);
  await endTranslatedSession(page);
  await expect(tourOf(page)).toBeHidden();
  await tryFinding(page).click();
  await expect(findingSwitch(page)).toBeFocused();
  await expect(tourOf(page)).toBeHidden();
});

test("trying automatic finding explains it on Home and can turn it on there", async ({ page }) => {
  await openHome(page);
  await tryFinding(page).focus();
  await page.keyboard.press("Enter");
  const tour = tourOf(page);
  await expect(tour.getByRole("heading")).toContainText("Let Meowcal find the subtitles");
  for (let step = 1; step < 4; step += 1) await page.keyboard.press("Enter");
  await expect(tour.getByText("Step 4 of 4")).toBeVisible();
  await tour.getByRole("button", { name: "Turn it on" }).click();
  await expect(tour).toBeHidden();
  await expect(page.getByRole("button", { name: "Start translation" })).toBeVisible();
});

test("skipping the finding tour goes on to its setting", async ({ page }) => {
  await openHome(page);
  await tryFinding(page).click();
  await tourOf(page).getByRole("button", { name: "Skip" }).click();
  await expect(tourOf(page)).toBeHidden();
  await expect(findingSwitch(page)).toBeFocused();
  await expect(findingSwitch(page)).not.toBeChecked();
});

test("closing the finding tour with Escape stays on Home", async ({ page }) => {
  await openHome(page);
  await tryFinding(page).click();
  await expect(tourOf(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tourOf(page)).toBeHidden();
  await expect(tryFinding(page)).toBeFocused();
});

for (const family of ["sketch", "minimal"]) {
  test(`the ${family} menu explains automatic finding the first time and turns it on`, async ({
    page,
  }) => {
    await openHome(page, [], family);
    const menu = page.locator(".home-finding button");
    const find = page.getByRole("option", { name: /^Find subtitles automatically/ });
    await expect(menu).toContainText("Draw the subtitle area");
    await menu.click();
    await find.click();
    const tour = tourOf(page);
    await expect(tour.getByRole("heading")).toHaveText(headings.finding);
    await page.keyboard.press("Escape");
    await expect(tour).toBeHidden();
    await expect(menu).toBeFocused();
    await expect(menu).toContainText("Draw the subtitle area");

    // Seen once, so this time the pick alone does it.
    await menu.click();
    await find.click();
    await expect(tour).toBeHidden();
    await expect(menu).toContainText("Find subtitles automatically");
    await expect(page.getByRole("button", { name: "Start translation" })).toBeVisible();
  });
}

test("skipping the introduction keeps what was picked in the menu", async ({ page }) => {
  await openHome(page, [], "sketch");
  const menu = page.locator(".home-finding button");
  await menu.click();
  await page.getByRole("option", { name: /^Find subtitles automatically/ }).click();
  await tourOf(page).getByRole("button", { name: "Skip" }).click();
  await expect(tourOf(page)).toBeHidden();
  await expect(menu).toContainText("Find subtitles automatically");
});
