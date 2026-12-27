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
      await page.setViewportSize({ width: 680, height: 500 });
      await page.route("**/api/settings", (route) => route.fulfill({ json: settings }));
      await page.route("**/api/subtitle-languages", (route) =>
        route.fulfill({ json: subtitleCatalog }),
      );
      await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
      await page.route("**/api/engine/{status,refresh}", (route) =>
        route.fulfill({ json: { phase: "folderMissing" } }),
      );
      await page.goto("/");
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await expect(
        page.getByRole("heading", { name: zh ? "找不到引擎文件夹" : "Engine folder not found" }),
      ).toBeVisible();
      const choose = page.getByRole("button", { name: zh ? "选择文件夹" : "Choose folder" });
      const download = page.getByRole("button", { name: zh ? "重新下载" : "Download again" });
      await expect(choose).toBeInViewport();
      await expect(download).toBeInViewport();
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
            ].includes(name)
          ) {
            window.calls.push([name, args]);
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
      await page.keyboard.press("Tab");
      await expect(download).toBeFocused();
      await page.keyboard.press("Shift+Tab");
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
      await download.press("Enter");
      await expect
        .poll(() => page.evaluate(() => window.calls.at(-1)[0]))
        .toBe("open_engine_wizard");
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
      await expect(download).toHaveCount(0);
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
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  await next.click();
  await expect(page.locator(".wizard-lead")).toContainText("1.13 GB");
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    bridge.isBrowserMode = () => false;
    bridge.invoke = async () => ({ modelBytes: 0, runtimeBundled: true });
    return bridge.event.emit("wizard-reset", false);
  });
  await next.click();
  await next.click();
  await expect(page.locator(".wizard-lead")).toContainText("0 MB");
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await page.evaluate(() => {
    window.TauriBridge.invoke = async () => ({ modelBytes: 1_133_080_512, runtimeBundled: true });
  });
  await next.click();
  await expect(page.locator(".wizard-lead")).toContainText("1.13 GB");
});
