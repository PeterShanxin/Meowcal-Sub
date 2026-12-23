import { expect, test } from "@playwright/test";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";

async function openHome(page, seen = []) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/ocr/languages", (route) =>
    route.fulfill({ json: ["zh-Hans-CN", "en-US"] }),
  );
  await page.route("**/api/engine/status", (route) => route.fulfill({ json: { phase: "ready" } }));
  await page.route("**/api/settings", (route) => route.fulfill({ json: defaultSettings }));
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

/** A session that showed a translated line has ended. */
const endTranslatedSession = (page) =>
  page.evaluate(() => {
    localStorage.setItem("meowcal.translatedOnce.v1", "1");
    document
      .querySelector("meowcal-app")
      .controller.publish({ running: false, busy: "idle", error: null });
  });

test("Home opens without a tour before the first translation", async ({ page }) => {
  await openHome(page);
  await expect(tryFinding(page)).toBeVisible();
  await expect(tourOf(page)).toBeHidden();
});

test("after a translated session the two tours follow each other, once", async ({ page }) => {
  await openHome(page);
  await expect(tryFinding(page)).toBeVisible();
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

test("an app closed after its first translation shows the tours at the next start", async ({
  page,
}) => {
  await openHome(page);
  await expect(tryFinding(page)).toBeVisible();
  await page.evaluate(() => localStorage.setItem("meowcal.translatedOnce.v1", "1"));
  await page.reload();
  const tour = tourOf(page);
  await expect(tour.getByRole("heading")).toHaveText("Subtitles in two places? Add an area");
  await page.keyboard.press("Escape");
  await expect(tour.getByRole("heading")).toContainText("Let Meowcal find the subtitles");
});

test("the finding tour opened from Home does not come back after a translation", async ({
  page,
}) => {
  await openHome(page, [finding]);
  await expect(tryFinding(page)).toBeVisible();
  await endTranslatedSession(page);
  const tour = tourOf(page);
  await expect(tour.getByRole("heading")).toHaveText("Subtitles in two places? Add an area");
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour).toBeHidden();
});

test("someone who saw both tours in an earlier version sees neither again", async ({ page }) => {
  await openHome(page, [areas, finding]);
  await expect(tryFinding(page)).toBeVisible();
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
