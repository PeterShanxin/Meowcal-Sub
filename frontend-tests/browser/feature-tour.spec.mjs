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

test("an update that brings both tours shows them one after the other", async ({ page }) => {
  await openHome(page);
  const tour = page.locator("dialog.feature-tour");
  await expect(tour.getByRole("heading")).toHaveText("Subtitles in two places? Add an area");
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour.getByRole("heading")).toContainText("Let Meowcal find the subtitles");
  await expect(tour).toBeVisible();
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour).toBeHidden();

  await page.reload();
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();
  await expect(tour).toBeHidden();
});

test("someone who saw the areas tour on 0.18.0 gets the finding tour next", async ({ page }) => {
  await openHome(page, ["meowcal.featureTour.subtitleAreas.v1"]);
  const tour = page.locator("dialog.feature-tour");
  await expect(tour.getByRole("heading")).toContainText("Let Meowcal find the subtitles");
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour).toBeHidden();
});
