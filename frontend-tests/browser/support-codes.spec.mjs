import { expect, test } from "@playwright/test";
import { subtitleCatalog } from "../subtitle-catalog.ts";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";

const settings = {
  ...defaultSettings,
  uiLanguage: "en",
  sourceLanguage: "ru",
  targetLanguage: "en",
};
const baseline = process.env.MEOWCAL_SUPPORT_SCREENSHOTS === "before";

async function open(page, path) {
  await page.route("**/api/settings", (route) =>
    route.fulfill({
      json:
        path === "/wizard.html"
          ? { ...settings, sourceLanguage: "en", targetLanguage: "zh-CN" }
          : settings,
    }),
  );
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
  await page.route("**/api/engine/{status,refresh}", (route) =>
    route.fulfill({ json: { phase: "ready", installed: true, serviceRunning: true } }),
  );
  await page.route("**/api/capture-region", (route) => route.fulfill({ json: null }));
  await page.goto(path);
}

async function screenshot(locator, name, testInfo) {
  if (!process.env.MEOWCAL_SUPPORT_SCREENSHOTS) return;
  await locator.screenshot({ path: testInfo.outputPath(name + ".png"), animations: "disabled" });
}

async function verifyCodeLayout(page, surface, name, testInfo) {
  if (baseline || process.env.MEOWCAL_SUPPORT_SCREENSHOTS === "before") return;
  const badge = surface.locator(".support-code-badge");
  const measure = () =>
    badge.evaluate((chip) => {
      // The code stands beside the text, or beside the buttons of a failed install.
      const row = chip.closest(".support-message, .error-actions");
      const text = row.querySelector(".support-message-text, button");
      const range = document.createRange();
      range.selectNodeContents(text);
      const line = range.getBoundingClientRect();
      const box = chip.getBoundingClientRect();
      const area = row.getBoundingClientRect();
      return {
        alignedRight: Math.abs(area.right - box.right) <= 2,
        sharesLine: Math.min(line.bottom, box.bottom) > Math.max(line.top, box.top),
        fits: row.scrollWidth <= row.clientWidth + 1 && chip.scrollWidth <= chip.clientWidth + 1,
      };
    });
  await expect(badge).toBeVisible();
  await expect.poll(measure).toEqual({ alignedRight: true, sharesLine: true, fits: true });
  await page.setViewportSize({ width: 360, height: 650 });
  await expect(badge).toBeVisible();
  await expect.poll(measure).toMatchObject({ alignedRight: true, fits: true });
  await screenshot(surface, name + "-narrow", testInfo);
  await page.setViewportSize({ width: 880, height: 650 });
}

async function expectMatchingSetupButtons(banner) {
  const retry = banner.getByRole("button", { name: "Try again" });
  const copy = banner.getByRole("button", { name: "Copy details" });
  await expect(retry).toBeVisible();
  await expect(copy).toBeVisible();
  await expect.poll(async () => (await retry.boundingBox()).height).toBe(36);
  await expect.poll(async () => (await copy.boundingBox()).height).toBe(36);
}

test("Setup shows the exact known code and keeps the unknown fallback", async ({
  page,
}, testInfo) => {
  await open(page, "/wizard.html");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    let attempts = 0;
    bridge.invoke = async (method, params) => {
      if (method === "wizard_install_engine") {
        await bridge.event.emit("wizard-output", { line: "Model: 34%" });
        throw ++attempts === 1
          ? "ENGINE_DOWNLOAD_STREAM"
          : "A path C:\\private\\profile could not be opened";
      }
      return invoke(method, params);
    };
  });
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Install", exact: true }).click();
  const banner = page.locator(".error-box");
  await expect(banner.locator(".support-code")).toHaveText(
    baseline ? "ENGINE_SETUP_FAILED" : "ENGINE_DOWNLOAD_STREAM",
  );
  await expect(
    page.getByRole("listitem").filter({ hasText: "AI translation model" }),
  ).toContainText("Failed");
  await screenshot(page.locator(".wizard-body").filter({ has: banner }), "setup", testInfo);
  await verifyCodeLayout(page, banner, "setup", testInfo);
  if (!baseline) {
    await expectMatchingSetupButtons(banner);
    await page.setViewportSize({ width: 360, height: 650 });
    await expectMatchingSetupButtons(banner);
    await page.setViewportSize({ width: 880, height: 650 });
  }
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(banner.locator(".support-code")).toHaveText("ENGINE_SETUP_FAILED");
  await expect(banner).not.toContainText("private");
});

test("Settings shows the reader support code without opening details", async ({
  page,
}, testInfo) => {
  await open(page, "/");
  await expect(page.locator(".language-source")).toBeEnabled();
  const reader = subtitleCatalog.find((language) => language.tag === "ru").readers[0];
  await page.evaluate((reader) => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    bridge.isBrowserMode = () => false;
    localStorage.setItem("meowcal.readerHint.ru", "1");
    bridge.invoke = async (method, params) => {
      if (method === "get_recognition_packs")
        return {
          packs: [
            {
              id: reader.id,
              installed: false,
              size: reader.size,
              tags: ["ru"],
              license: "Apache-2.0",
            },
          ],
          installing: null,
        };
      if (method === "install_recognition_pack")
        throw "CORE_ENGINE_DOWNLOAD_STREAM: ENGINE_DOWNLOAD_STREAM: Recognition pack from models.example.test: connection closed";
      return invoke(method, params);
    };
  }, reader);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  const list = page.locator("meowcal-recognition-packs");
  await list.getByRole("button", { name: "Install", exact: true }).click();
  const error = list.getByRole("alert");
  await expect(error).toContainText("Check your connection");
  await expect(list.locator("details")).not.toHaveAttribute("open", "");
  if (baseline) await expect(error.locator(".support-code")).toHaveCount(0);
  else await expect(error.locator(".support-code")).toHaveText("ENGINE_DOWNLOAD_STREAM");
  await screenshot(list.locator(".."), "reader", testInfo);
  await verifyCodeLayout(page, error, "reader", testInfo);
});

test("Home error toast exposes the capture fault already used by feedback", async ({
  page,
}, testInfo) => {
  await open(page, "/");
  await expect(page.locator(".language-source")).toBeEnabled();
  await page.evaluate(() =>
    window.TauriBridge.event.emit("capture-status", {
      isError: true,
      message: "Screen capture failed",
      faultCode: "CAPTURE_FAILED",
      feedbackToken: "fixture/5",
    }),
  );
  const toast = page.locator(".toast.error");
  await expect(toast.getByRole("button", { name: "Report error" })).toBeVisible();
  if (baseline) await expect(toast.locator(".support-code")).toHaveCount(0);
  else await expect(toast.locator(".support-code")).toHaveText("CAPTURE_FAILED");
  await screenshot(toast, "home", testInfo);
  await verifyCodeLayout(page, toast, "home", testInfo);
});

for (const [name, command, code, message] of [
  [
    "engine startup",
    "wizard_start_service",
    "CORE_START_FAILED",
    "The translation engine didn’t start.",
  ],
  [
    "first translation",
    "wizard_test_translation",
    "ENGINE_SAMPLE_TRANSLATION_FAILED",
    "The first translation test failed.",
  ],
]) {
  test(`Setup identifies a post-install failure: ${name}`, async ({ page }) => {
    test.skip(baseline, "The old UI intentionally did not distinguish these stages.");
    await open(page, "/wizard.html");
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.evaluate(
      ({ command, code }) => {
        const bridge = window.TauriBridge;
        const invoke = bridge.invoke.bind(bridge);
        bridge.invoke = async (method, params) => {
          if (method === command) throw code;
          if (["wizard_install_engine", "wizard_start_service"].includes(method)) return undefined;
          if (method === "refresh_engine_status") return { phase: "ready", serviceRunning: true };
          return invoke(method, params);
        };
      },
      { command, code },
    );
    await page.getByRole("checkbox", { name: /I agree/ }).check();
    await page.getByRole("button", { name: "Install", exact: true }).click();
    const banner = page.locator(".error-box");
    await expect(banner).toContainText(message);
    await expect(banner.locator(".support-code")).toHaveText(code);
  });
}

test("Home does not reuse a prior capture code for an unrelated error", async ({ page }) => {
  test.skip(baseline, "Only the new UI can render a visible code.");
  await open(page, "/");
  await expect(page.locator(".language-source")).toBeEnabled();
  await page.evaluate(() => {
    const app = document.querySelector("meowcal-app");
    app.controller.publish({
      error: "No capture region set",
      captureFault: { code: "CAPTURE_FAILED", message: "Earlier capture error" },
    });
  });
  const toast = page.locator(".toast.error");
  await expect(toast).toBeVisible();
  await expect(toast.locator(".support-code")).toHaveCount(0);
});
