import { expect, test as base } from "@playwright/test";

const test = base.extend({
  page: async ({ page }, use) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await use(page);
    expect(errors, "No uncaught exceptions while using the real frontend").toEqual([]);
  },
});

test("main navigation remains usable with an offline backend", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveTitle("Meowcal Sub");
  await expect(page.locator("#browser-mode-indicator")).toBeVisible();
  const heading = page.getByRole("heading", { name: "Start the browser backend", exact: true });
  await expect(heading).toBeVisible();
  await expect(heading).toHaveAttribute("aria-live", "polite");
  await expect(page.getByRole("button", { name: "Backend unavailable" })).toBeDisabled();
  await expect(page.getByRole("combobox", { name: "Original subtitle language" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Translation language" })).toBeVisible();
  expect(await page.evaluate(() => globalThis.TauriBridge.API_BASE)).toBe(
    `http://127.0.0.1:${process.env.MEOWCAL_HTTP_PORT}/api`,
  );

  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await expect(navigation).toBeInViewport();
  const settings = navigation.getByRole("button", { name: "Settings", exact: true });
  await settings.focus();
  await expect(settings).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(settings).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  const engine = page.locator(".list-row", { hasText: "Translation engine" });
  await expect(engine).toContainText("Backend offline");
  await expect(engine.getByRole("button", { name: "Test", exact: true })).toBeDisabled();
  await expect(engine.getByRole("button", { name: "Set up", exact: true })).toHaveCount(0);
  const repair = engine.getByRole("button", { name: "Check & Repair", exact: true });
  await repair.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  await expect(dialog).toContainText("Open the desktop app to check this device.");
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(engine).not.toContainText("Installed and working");

  await navigation.getByRole("button", { name: "Subtitle style", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Subtitle style", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Subtitle preview" })).toBeVisible();
  await expect(page.getByRole("slider", { name: /Text size/ })).toBeVisible();
  await navigation.getByRole("button", { name: "Home", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Start the browser backend" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Select subtitle area", exact: true })).toHaveCount(
    0,
  );
});

test("the offline page does not offer area selection", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Start the browser backend" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Select subtitle area", exact: true })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Backend unavailable" })).toBeDisabled();
});

test("setup navigation never claims OCR installation or translation readiness offline", async ({
  page,
}) => {
  await page.goto("/wizard.html");
  await expect(page).toHaveTitle("Set up Meowcal Sub");
  await expect(page.getByRole("heading", { name: "Welcome to Meowcal Sub" })).toBeVisible();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(page.getByRole("alert")).not.toBeEmpty();

  const retry = page.getByRole("button", { name: "Try again", exact: true });
  await expect(retry).toBeInViewport();
  await retry.focus();
  await expect(retry).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(retry).toBeEnabled();
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Install recognition" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Set up", exact: true })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Ready to watch" })).toHaveCount(0);
  await expect(page.locator(".status-chip.tone-success")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Welcome to Meowcal Sub" })).toBeVisible();
});
