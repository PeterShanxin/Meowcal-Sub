import { expect, test } from "@playwright/test";
import { subtitleCatalog } from "../subtitle-catalog.ts";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";

for (const theme of ["midnight", "porcelain"]) {
  for (const uiLanguage of ["en", "zh-CN"]) {
    test("Moved engine on Home, " + uiLanguage + " in " + theme, async ({ page }) => {
      const zh = uiLanguage === "zh-CN";
      const settings = structuredClone(defaultSettings);
      settings.translation.localEngine.model = "hy-mt";
      settings.uiLanguage = uiLanguage;
      settings.appearance = { theme, reduceMotion: true };
      await page.setViewportSize({ width: 546, height: 422 });
      await page.route("**/api/settings", (route) => route.fulfill({ json: settings }));
      await page.route("**/api/subtitle-languages", (route) =>
        route.fulfill({ json: subtitleCatalog }),
      );
      await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
      await page.route("**/api/engine/{status,refresh}", (route) =>
        route.fulfill({ json: { phase: "folderMissing", repairBytes: 1133080512 } }),
      );
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(
        page.getByRole("heading", { name: zh ? "找不到引擎文件夹" : "Engine folder not found" }),
      ).toBeVisible();
      const choose = page.getByRole("button", { name: zh ? "选择文件夹" : "Choose folder" });
      const repair = page.getByRole("button", {
        name: zh ? "修复（1.13 GB）" : "Repair (1.13 GB)",
      });
      await expect(choose).toBeInViewport();
      await expect(repair).toBeInViewport();
      await page.evaluate(() => {
        window.calls = [];
        const invoke = window.TauriBridge.invoke.bind(window.TauriBridge);
        window.TauriBridge.invoke = async (name, args) => {
          if (
            [
              "plugin:dialog|open",
              "locate_engine_folder",
              "open_engine_wizard",
              "wizard_install_engine",
              "repair_engine_folder",
              "cancel_engine_repair",
            ].includes(name)
          ) {
            window.calls.push([name, args]);
            if (name === "repair_engine_folder") {
              await window.TauriBridge.event.emit("engine-repair-progress", "Model: 48%");
              return new Promise((resolve) => {
                window.finishRepair = resolve;
              });
            }
            if (name === "cancel_engine_repair") window.finishRepair();
            if (name === "plugin:dialog|open") return "E:\\cache";
            if (name === "locate_engine_folder") throw "ENGINE_FOLDER_MODEL";
            return;
          }
          return invoke(name, args);
        };
      });
      await page.locator("#home-title").focus();
      for (
        let i = 0;
        i < 10 && !(await choose.evaluate((button) => document.activeElement === button));
        i++
      )
        await page.keyboard.press("Tab");
      await expect(choose).toBeFocused();
      await expect(choose).toHaveCSS("outline-style", "solid");
      await expect(choose).toHaveCSS("text-decoration-line", "underline");
      await page.keyboard.press("Shift+Tab");
      await expect(repair).toBeFocused();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      await expect(page.locator(".toast")).toContainText(
        zh ? "模型缺失或损坏" : "model is missing or damaged",
      );
      const calls = await page.evaluate(() => window.calls);
      expect(calls).toEqual([
        [
          "plugin:dialog|open",
          {
            options: {
              directory: true,
              multiple: false,
              title: zh ? "选择文件夹" : "Choose folder",
            },
          },
        ],
        ["locate_engine_folder", { folder: "E:\\cache" }],
      ]);
      await repair.press("Enter");
      await expect(page.getByRole("progressbar")).toHaveAttribute("value", "42");
      await expect(page.getByText("42%")).toBeInViewport();
      await page.getByRole("button", { name: zh ? "取消" : "Cancel", exact: true }).click();
      await expect(repair).toBeEnabled();
      expect(await page.evaluate(() => window.calls.slice(2).map(([name]) => name))).toEqual([
        "repair_engine_folder",
        "cancel_engine_repair",
      ]);
      await page.evaluate(() => {
        const invoke = window.TauriBridge.invoke;
        window.TauriBridge.invoke = async (name, args) => {
          if (name === "locate_engine_folder") return;
          if (name === "refresh_engine_status") return { phase: "ready", serviceRunning: true };
          return invoke(name, args);
        };
      });
      await choose.press("Enter");
      await expect(choose).toHaveCount(0);
      await expect(repair).toHaveCount(0);
      await expect(page.locator(".home-action")).toBeEnabled();
    });
  }
}

test("reopening Setup counts a model checked since the last visit", async ({ page }) => {
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { ...defaultSettings, uiLanguage: "en" } }),
  );
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
  await page.goto("/wizard.html");
  const start = page.getByRole("button", { name: "Start", exact: true });
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await start.click();
  await next.click();
  await expect(page.locator(".wizard-lead")).toContainText("1.13 GB");
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    bridge.isBrowserMode = () => false;
    const invoke = bridge.invoke.bind(bridge);
    window.modelBytes = 0;
    bridge.invoke = async (name, args) =>
      name === "wizard_downloads"
        ? { modelBytes: window.modelBytes, runtimeBundled: true }
        : invoke(name, args);
    return bridge.event.emit("wizard-reset", false);
  });
  // Reopening starts at the welcome step, just like a fresh Setup.
  await start.click();
  await next.click();
  await expect(page.locator(".wizard-lead")).toContainText("0 MB");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.evaluate(() => {
    window.modelBytes = 1_133_080_512;
  });
  await next.click();
  await expect(page.locator(".wizard-lead")).toContainText("1.13 GB");
});

test("checking a disconnected drive leaves Choose folder available and protects Core settings", async ({
  page,
}) => {
  let connected = false;
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { ...defaultSettings, uiLanguage: "en" } }),
  );
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/engine/{status,refresh}", (route) =>
    route.fulfill({
      json: connected ? { phase: "ready" } : { phase: "busy", searching: true, missingDrive: "D" },
    }),
  );
  await page.goto("/");
  await expect.soft(page.locator("#home-title")).toHaveText("Connect drive D:", { timeout: 1500 });
  await expect
    .soft(page.getByRole("button", { name: "Choose folder" }))
    .toBeEnabled({ timeout: 1000 });
  await expect.soft(page.getByText("Checking files…")).toBeVisible({ timeout: 1000 });
  await expect(page.getByRole("button", { name: /Repair \(/ })).toHaveCount(0);
  await page.evaluate(
    (id) => {
      const original = window.TauriBridge.invoke.bind(window.TauriBridge);
      window.TauriBridge.invoke = async (method, params) =>
        method === "get_recognition_packs"
          ? {
              packs: [
                { id, tags: ["ru"], size: 1234, installed: window.installed, license: "test" },
              ],
            }
          : original(method, params);
    },
    subtitleCatalog.find((entry) => entry.tag === "ru").readers[0].id,
  );
  const button = (name) => page.getByRole("button", { name, exact: true });
  await button("Settings").click();
  await button("Translation").click();
  await expect
    .soft(page.getByRole("combobox", { name: /^Profile/ }))
    .toBeDisabled({ timeout: 1000 });
  await button("Engine").click();
  const cpu = page.getByRole("switch", { name: "CPU compatibility mode" });
  await expect.soft(cpu).toBeDisabled({ timeout: 1000 });
  await expect.soft(button("Check & Repair")).toBeDisabled({ timeout: 1000 });
  await expect.soft(button("Install")).toBeDisabled({ timeout: 1000 });
  await page.evaluate(() => (window.installed = true));
  connected = true;
  await expect(cpu).toBeEnabled();
  await expect(button("Remove")).toBeEnabled({ timeout: 6500 });
});
