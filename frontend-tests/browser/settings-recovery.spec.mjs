import { expect, test } from "@playwright/test";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";

const DAMAGED = "C:\\Users\\viewer\\AppData\\Roaming\\com.meowcal.sub\\config.corrupt.json";

async function openHome(page, settingsRecovery) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/api/ocr/languages", (route) =>
    route.fulfill({ json: ["zh-Hans-CN", "en-US"] }),
  );
  await page.route("**/api/engine/status", (route) => route.fulfill({ json: { phase: "ready" } }));
  await page.route("**/api/settings", (route) => route.fulfill({ json: defaultSettings }));
  await page.addInitScript(() => localStorage.setItem("meowcal.setupAcknowledged", "true"));
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Select subtitle area" })).toBeEnabled();
  await page.evaluate(
    (recovery) => {
      window.calls = [];
      window.TauriBridge.invoke = async (command, args) => {
        window.calls.push([command, args]);
        return null;
      };
      // Every native build has this surface, also one that cannot restart itself.
      window.TauriBridge.updates = { restart: async () => window.calls.push(["restart"]) };
      // From here on the areas tour is due, and must wait for the notice.
      localStorage.setItem("meowcal.translatedOnce.v1", "1");
      document.querySelector("meowcal-app").controller.publish({ settingsRecovery: recovery });
    },
    settingsRecovery && { canRestart: true, ...settingsRecovery },
  );
}

const notice = (page) => page.locator(".settings-recovery");
const tour = (page) => page.locator("dialog.feature-tour");
const calls = (page) => page.evaluate(() => window.calls);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("meowcal.featureTour.findSubtitles.v1", "1"));
});

test("a normal start shows no notice", async ({ page }) => {
  await openHome(page, null);
  await expect(notice(page)).toHaveCount(0);
});

test("a restored file says which copy is in use and shows the damaged one", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("meowcal.featureTour.subtitleAreas.v1", "1"));
  await openHome(page, {
    kind: "restored",
    backupSavedAtMs: Date.UTC(2026, 0, 5, 12),
    damagedFile: DAMAGED,
  });
  await expect(notice(page)).toContainText("restored the copy from January 5");
  await expect(notice(page).getByRole("button")).toHaveCount(2);
  await notice(page).getByRole("button", { name: "Show the damaged file" }).click();
  expect(await calls(page)).toContainEqual([
    "plugin:opener|reveal_item_in_dir",
    { paths: [DAMAGED] },
  ]);
  const language = page.locator(".language-source");
  const [card, below] = [await notice(page).boundingBox(), await language.boundingBox()];
  expect(card.y + card.height).toBeLessThanOrEqual(below.y);
});

test("closing the notice lets the tour open, and it does not come back in this run", async ({
  page,
}) => {
  const recovery = { kind: "inUse", backupSavedAtMs: null, damagedFile: null, canRestart: true };
  await openHome(page, recovery);
  await notice(page).getByRole("button", { name: "Reopen Meowcal" }).click();
  expect(await calls(page)).toContainEqual(["restart"]);
  await expect(tour(page)).toBeHidden();
  await expect(page.locator("meowcal-usage")).toHaveCount(0);
  // Keep the area tour due while recovery owns Home. Simulating it as already
  // seen would let the theme notice legitimately take this run's prompt turn.
  await notice(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(page.locator("meowcal-usage")).toHaveCount(1);
  await expect(tour(page)).toBeVisible();
  await expect(tour(page).getByRole("button", { name: "Next" })).toBeFocused();
  await expect(page.locator(".theme-notice")).toHaveCount(0);

  await page.evaluate(
    (again) =>
      document.querySelector("meowcal-app").controller.publish({ settingsRecovery: { ...again } }),
    recovery,
  );
  await expect(notice(page)).toHaveCount(0);
});

test("closing recovery returns focus to Home when no guide is due", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("meowcal.featureGuidesOpened.v1", "1"));
  await openHome(page, { kind: "inUse", backupSavedAtMs: null, damagedFile: null });
  await notice(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(notice(page)).toHaveCount(0);
  await expect(tour(page)).toBeHidden();
  await expect(page.locator("#home-title")).toBeFocused();
});

test("default settings offer Setup, and opening it closes the notice", async ({ page }) => {
  await openHome(page, { kind: "defaults", backupSavedAtMs: null, damagedFile: DAMAGED });
  await expect(notice(page)).toContainText("back to its default settings");
  await notice(page).getByRole("button", { name: "Set up again" }).click();
  expect((await calls(page)).map(([command]) => command)).toContain("open_engine_wizard");
  await expect(notice(page)).toHaveCount(0);
});

test("a copy that cannot restart itself offers to quit", async ({ page }) => {
  await openHome(page, {
    kind: "inUse",
    backupSavedAtMs: null,
    damagedFile: null,
    canRestart: false,
  });
  await notice(page).getByRole("button", { name: "Quit Meowcal" }).click();
  const commands = (await calls(page)).map(([command]) => command);
  expect(commands).toContain("quit_initial_setup");
  expect(commands).not.toContain("restart");
});

test("a change in a run that cannot save offers to reopen, and does not hide later messages", async ({
  page,
}) => {
  await openHome(page, { kind: "inUse", backupSavedAtMs: null, damagedFile: null });
  await page.evaluate(() => {
    window.TauriBridge.invoke = async (command) => {
      if (command === "save_settings") throw "SETTINGS_NOT_SAVED: config.json is left alone";
      return null;
    };
  });
  await page.getByRole("button", { name: "Subtitle style", exact: true }).click();
  await page.getByRole("button", { name: "Light", exact: true }).click();
  const toast = page.locator(".toast");
  await expect(toast).toContainText("Not saved: Background.");
  await expect(toast.getByRole("button", { name: "Retry save" })).toHaveCount(0);
  await toast.getByRole("button", { name: "Reopen Meowcal" }).click();
  expect(await calls(page)).toContainEqual(["restart"]);

  await toast.getByRole("button", { name: "Dismiss" }).click();
  await expect(toast).toHaveCount(0);
  await page.evaluate(() =>
    document.querySelector("meowcal-app").controller.publish({ notice: "Translation stopped" }),
  );
  await expect(toast).toContainText("Translation stopped");
});

test("a button that fails says so", async ({ page }) => {
  await openHome(page, { kind: "restored", backupSavedAtMs: null, damagedFile: DAMAGED });
  await page.evaluate(() => {
    window.TauriBridge.invoke = async () => {
      throw new Error("The file is gone");
    };
  });
  await notice(page).getByRole("button", { name: "Show the damaged file" }).click();
  await expect(page.locator(".toast-message, [role=alert]").first()).toBeVisible();
});

test("the main button stays in view in the smallest window", async ({ page }) => {
  await page.setViewportSize({ width: 546, height: 422 });
  // Home picks its greeting at random. This one is the longest.
  await page.addInitScript(() => (Math.random = () => 0.68));
  await openHome(page, {
    kind: "inUse",
    backupSavedAtMs: Date.UTC(2025, 11, 20, 12),
    damagedFile: null,
  });
  await expect(notice(page)).toBeVisible();
  await expect(page.locator("#home-title")).toHaveText("You’re here. Might as well watch one.");
  const button = await page.getByRole("button", { name: "Select subtitle area" }).boundingBox();
  const nav = await page.locator(".app-nav").boundingBox();
  expect(button.y + button.height).toBeLessThanOrEqual(nav.y);
});
