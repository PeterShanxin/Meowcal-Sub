import { expect, test } from "@playwright/test";
import { subtitleCatalog } from "../subtitle-catalog.ts";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";

// `config.rs` starts with this pair.
const shipped = { sourceLanguage: "en-US", targetLanguage: "zh-CN" };

async function openLanguages(page, pair = shipped) {
  const stored = { ...defaultSettings, uiLanguage: "en", ...pair };
  await page.route("**/api/settings", (route) => {
    if (route.request().method() === "POST") Object.assign(stored, route.request().postDataJSON());
    return route.fulfill({ json: stored });
  });
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
  await page.setViewportSize({ width: 680, height: 500 });
  await page.goto("/wizard.html");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Choose your languages" })).toBeFocused();
  return {
    stored,
    source: page.getByRole("button", { name: /^Original subtitles/ }),
    target: page.getByRole("button", { name: /^Translate into/ }),
    next: page.getByRole("button", { name: "Continue", exact: true }),
  };
}

test("reopened Setup reads the saved pair and keeps a deliberate edit", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("meowcal.setupAcknowledged", "true"));
  const { stored, source, target } = await openLanguages(page, {
    sourceLanguage: "zh-CN",
    targetLanguage: "en-US",
  });
  await page.getByRole("button", { name: "Back" }).click();
  Object.assign(stored, { sourceLanguage: "ja-JP", targetLanguage: "fr-FR" });
  const reopen = () => page.evaluate(() => window.TauriBridge.event.emit("wizard-reset", false));
  await reopen();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(source).toContainText("Japanese");
  await expect(target).toContainText("French");
  await page.evaluate(() => document.querySelector("meowcal-setup").saveLanguages());
  expect(stored.sourceLanguage).toBe("ja-JP");

  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke;
    bridge.invoke = (command, args) => {
      if (command !== "get_settings") return invoke(command, args);
      bridge.invoke = invoke;
      return new Promise((resolve) => (window.finishRead = resolve));
    };
  });
  await reopen();
  await expect(page.getByRole("button", { name: "Checking this PC…" })).toBeDisabled();
  await reopen();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await source.click();
  await page.getByRole("option", { name: "Korean", exact: true }).click();
  await page.evaluate((settings) => window.finishRead(settings), defaultSettings);
  await expect(source).toContainText("Korean");
  await page.evaluate(() => document.querySelector("meowcal-setup").saveLanguages());
  expect(stored).toMatchObject({ sourceLanguage: "ko-KR", targetLanguage: "fr-FR" });
});

test("a failed reopen offers retry before continuing", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("meowcal.setupAcknowledged", "true"));
  const { next, source, target } = await openLanguages(page, {
    sourceLanguage: "ja-JP",
    targetLanguage: "fr-FR",
  });
  await page.route("**/api/settings", (route) => route.fulfill({ status: 503 }), { times: 1 });
  await page.evaluate(() => window.TauriBridge.event.emit("wizard-reset", false));
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(next).toBeEnabled();
  await expect(source).toContainText("Japanese");
  await expect(target).toContainText("French");
});

for (const { locale, target: expected } of [
  { locale: "zh-CN", target: /Simplified/ },
  { locale: "en-US", target: /English/ },
  { locale: "ko-KR", target: /Korean/ },
]) {
  test.describe(`Windows in ${locale}`, () => {
    test.use({ locale });

    test("a first setup translates into the Windows language and asks for the other", async ({
      page,
    }) => {
      const { source, target, next } = await openLanguages(page);
      await expect(target).toHaveText(expected);
      await expect(source).toContainText("Choose a language");
      await expect(next).toBeDisabled();
      await next.click({ force: true });
      await expect(source).toBeFocused();
      await expect(source).toHaveCSS("outline-style", "solid");
      await expect(page.getByRole("heading", { name: "Choose your languages" })).toBeVisible();
      const swap = page.getByRole("button", { name: "Swap languages" });
      await expect(swap).toHaveAttribute("aria-disabled", "true");
      await expect(swap).toHaveAttribute(
        "aria-description",
        "Choose the original subtitle language first.",
      );
    });
  });
}

test.describe("on a Chinese PC", () => {
  test.use({ locale: "zh-CN" });

  test("the keyboard picks the subtitle language, and Setup saves the pair", async ({ page }) => {
    const { stored, source, target, next } = await openLanguages(page);
    await source.focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByRole("combobox")).toBeFocused();
    await expect(page.getByRole("option", { selected: true })).toHaveCount(0);
    await page.keyboard.type("Japanese");
    await page.keyboard.press("Enter");
    await expect(source).toBeFocused();
    await expect(source).toContainText("Japanese");
    await expect(target).toContainText("Simplified");
    await next.click();
    await expect(page.getByRole("heading", { name: "Review the downloads" })).toBeFocused();
    await page.evaluate(() => document.querySelector("meowcal-setup").saveLanguages());
    expect(stored).toMatchObject({ sourceLanguage: "ja-JP", targetLanguage: "zh-CN" });
  });

  test("a picked shipped language is still there when Setup opens again", async ({ page }) => {
    const { source } = await openLanguages(page);
    await source.click();
    await page.getByRole("option", { name: "English", exact: true }).click();
    const again = await openLanguages(page);
    await expect(again.source).toContainText("English");
    await expect(again.target).toContainText("Simplified");
    await expect(again.next).toBeEnabled();
  });

  test("a stored pair stays when Setup was closed during the download", async ({ page }) => {
    const { source, target, next } = await openLanguages(page, {
      sourceLanguage: "ja-JP",
      targetLanguage: "fr-FR",
    });
    await expect(source).toContainText("Japanese");
    await expect(target).toContainText("French");
    await expect(next).toBeEnabled();
  });
});
