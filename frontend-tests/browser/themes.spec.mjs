import { expect, test } from "@playwright/test";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";
import { subtitleCatalog } from "../subtitle-catalog.ts";

const engine = { localEngine: { model: "hy-mt", timeoutMs: 30000, cpuOnly: false } };

/** Opens Home with the settings a user already has; what the app saves is kept in `saved`. */
async function openHome(page, appearance, translation = engine) {
  const settings = {
    ...structuredClone(defaultSettings),
    uiLanguage: "en",
    translation: { ...structuredClone(defaultSettings.translation), ...translation },
  };
  delete settings.appearance;
  if (appearance) settings.appearance = appearance;
  const saved = { current: settings };
  await page.emulateMedia({ reducedMotion: "reduce", colorScheme: "dark" });
  await page.route("**/api/**", (route) => route.fulfill({ json: null }));
  await page.route("**/api/settings", async (route) => {
    if (route.request().method() !== "GET") saved.current = route.request().postDataJSON();
    await route.fulfill({ json: saved.current });
  });
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US", "ja-JP"] }));
  await page.route("**/api/engine/{status,refresh}", (route) =>
    route.fulfill({ json: { phase: "ready", serviceRunning: true, installed: true } }),
  );
  await page.addInitScript(() => localStorage.setItem("meowcal.setupAcknowledged", "true"));
  await page.goto("/");
  await expect(page.locator(".home-action")).toBeEnabled();
  return saved;
}

const root = (page) => page.locator("html");
const notice = (page) => page.locator(".theme-notice");
const card = (page, name) => page.locator(".family-card", { hasText: name });
const lastSaved = (saved) => () => saved.current.appearance;
async function openThemes(page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await expect(card(page, "Sketch")).toBeVisible();
}

for (const [name, theme] of [
  ["midnight", "midnight"],
  ["porcelain", "porcelain"],
  ["aurora", "aurora"],
  ["cinema", "cinema"],
  ["system", "midnight"],
  [undefined, "midnight"],
]) {
  test(`an upgrade keeps ${name ?? "the look nobody ever chose"} and invites once`, async ({
    page,
  }) => {
    const saved = await openHome(page, name && { theme: name, reduceMotion: false });
    await expect(root(page)).toHaveAttribute("data-theme", theme);
    await expect(root(page)).toHaveAttribute("data-family", "classic");
    await expect(notice(page)).toBeVisible();
    // The notice holds nothing up: Start works under it.
    await expect(page.locator(".home-action")).toBeEnabled();
    await expect.poll(lastSaved(saved)).toMatchObject({
      family: "classic",
      origin: "kept",
      notice: "shown",
    });
    await notice(page).getByRole("button", { name: "Dismiss" }).click();
    await expect(notice(page)).toHaveCount(0);
    await page.reload();
    await expect(page.locator(".home-action")).toBeEnabled();
    await expect(root(page)).toHaveAttribute("data-theme", theme);
    await expect(notice(page)).toHaveCount(0);
  });
}

test("a notice nobody closed doesn't come back after a restart either", async ({ page }) => {
  const saved = await openHome(page, { theme: "aurora", reduceMotion: false });
  await expect(notice(page)).toBeVisible();
  await expect.poll(lastSaved(saved)).toMatchObject({ notice: "shown" });
  await page.reload();
  await expect(page.locator(".home-action")).toBeEnabled();
  await expect(notice(page)).toHaveCount(0);
});

test("an earlier user explores, switches, and can go back to the old look", async ({ page }) => {
  const saved = await openHome(page, { theme: "aurora", reduceMotion: false });
  await notice(page).getByRole("button", { name: "Explore themes" }).click();
  await expect(page.locator("#theme-label")).toBeFocused();
  await expect.poll(lastSaved(saved)).toMatchObject({ notice: "explored", origin: "kept" });

  await card(page, "Sketch").click();
  await expect(root(page)).toHaveAttribute("data-theme", "sketch-dark");
  await expect.poll(lastSaved(saved)).toMatchObject({ family: "sketch", origin: "switched" });

  await card(page, "Classic").click();
  await expect(root(page)).toHaveAttribute("data-theme", "aurora");
  await expect.poll(lastSaved(saved)).toMatchObject({
    family: "classic",
    theme: "aurora",
    origin: "returned",
  });
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(notice(page)).toHaveCount(0);
});

test("a new user gets Sketch in Windows' own light or dark, and no notice", async ({ page }) => {
  await openHome(page, undefined, { localEngine: { model: null } });
  await expect(root(page)).toHaveAttribute("data-theme", "sketch-dark");
  await page.emulateMedia({ colorScheme: "light" });
  await expect(root(page)).toHaveAttribute("data-theme", "sketch-light");
  await expect(page.locator(".home-heading meowcal-art svg")).toBeVisible();
  await expect(notice(page)).toHaveCount(0);
});

test("theme and light or dark are picked apart, and each family remembers its own", async ({
  page,
}) => {
  const saved = await openHome(page, { family: "sketch", origin: "chosen" });
  await openThemes(page);
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(root(page)).toHaveAttribute("data-theme", "sketch-light");
  await card(page, "Minimal").click();
  await expect(root(page)).toHaveAttribute("data-theme", "minimal-light");
  // Classic has palettes in place of light and dark.
  await card(page, "Classic").click();
  await expect(page.getByRole("button", { name: "Light", exact: true })).toHaveCount(0);
  await page.locator(".theme-choice", { hasText: "Porcelain" }).click();
  await expect(root(page)).toHaveAttribute("data-theme", "porcelain");
  await card(page, "Sketch").click();
  await expect(root(page)).toHaveAttribute("data-theme", "sketch-light");
  await expect.poll(lastSaved(saved)).toMatchObject({
    family: "sketch",
    mode: "light",
    theme: "porcelain",
    origin: "chosen",
  });
});

test("the drawings stand still when motion is reduced", async ({ page }) => {
  await openHome(page, { family: "sketch", origin: "chosen" });
  const moving = () =>
    page
      .locator(".home-heading meowcal-art")
      .evaluate(
        (art) =>
          art.getAnimations({ subtree: true }).filter((one) => one.playState === "running").length,
      );
  await expect(page.locator(".home-heading meowcal-art svg")).toBeVisible();
  await expect.poll(moving).toBe(0);
});

for (const family of ["sketch", "minimal"]) {
  test(`${family} has a Subtitle style page of its own that changes the same settings`, async ({
    page,
  }) => {
    const saved = await openHome(page, { family, origin: "chosen" });
    await page.getByRole("button", { name: "Subtitle style", exact: true }).click();
    await expect(page.locator("meowcal-choice-menu")).toHaveCount(0);
    const text = page.locator(".subtitle-preview .subtitle-text");
    await page.locator('.ink-choice[title="Yellow"]').click();
    await expect(text).toHaveCSS("color", "rgb(255, 226, 122)");
    await page.getByRole("button", { name: "Light", exact: true }).click();
    await expect(page.getByRole("radio", { name: "Brown" })).toBeChecked();
    const places = page.getByRole("radiogroup", { name: "Where subtitles first appear" });
    await expect(places.getByRole("radio", { name: "Below the subtitle area" })).toBeChecked();
    await places.getByText("Over the subtitle area").click();
    // The arrow keys move through the pictures as through any other choice.
    await page.keyboard.press("ArrowUp");
    await expect(places.getByRole("radio", { name: "Above the subtitle area" })).toBeChecked();
    await expect
      .poll(() => saved.current.overlay)
      .toMatchObject({
        textColor: "#FFE27A",
        lightBackground: true,
        plateInitialPosition: "above",
      });
    await page.getByRole("button", { name: "Reset to defaults" }).click();
    await expect(places.getByRole("radio", { name: "Below the subtitle area" })).toBeChecked();
    // At high zoom nothing runs off the side.
    await page.setViewportSize({ width: 320, height: 500 });
    const spare = () => page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth);
    await expect.poll(spare).toBe(0);
  });
}
