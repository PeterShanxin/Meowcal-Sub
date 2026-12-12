import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";
import { subtitleCatalog } from "../subtitle-catalog.ts";

const body = JSON.stringify(
  JSON.parse(
    readFileSync(new URL("../../services/feedback/usage-example.v2.json", import.meta.url), "utf8"),
  ),
);

async function capture(page, name) {
  const folder = process.env.MEOWCAL_USAGE_SCREENSHOTS;
  if (folder) {
    await page.screenshot({ path: join(folder, name + ".png"), animations: "disabled" });
  }
}

async function open(page, { available = true, language = "en", setup = false } = {}) {
  await page.setViewportSize({ width: 680, height: 500 });
  const settings = { ...defaultSettings, uiLanguage: language };
  await page.route("**/api/settings", (route) => route.fulfill({ json: settings }));
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/ocr/languages", (route) =>
    route.fulfill({ json: ["zh-Hans-CN", "en-US"] }),
  );
  await page.route("**/api/engine/{status,refresh}", (route) =>
    route.fulfill({ json: { phase: "ready" } }),
  );
  await page.goto(setup ? "/wizard.html" : "/");
  if (setup) {
    await page.waitForFunction(() => document.querySelector("meowcal-setup")?.loading === false);
  } else {
    await page.waitForFunction(
      () => document.querySelector("meowcal-app")?.snapshot.busy === "idle",
    );
  }
  await page.evaluate(
    ({ available, body, setup }) => {
      // Use the real surfaces, but no native data, consent storage or network.
      document.querySelector("#browser-mode-indicator")?.remove();
      const bridge = window.TauriBridge;
      const invoke = bridge.invoke.bind(bridge);
      bridge.isBrowserMode = () => false;
      const state = (window.usageTest = {
        decisions: [],
        fail: false,
        asked: false,
        enabled: false,
        body,
      });
      bridge.invoke = async (method, args) => {
        if (method === "automatic_profile") return null;
        if (method === "usage_status") {
          const ask = available && !state.asked && args.prompt;
          if (ask) state.asked = true;
          return { available, ask, enabled: state.enabled };
        }
        if (method === "usage_preview") return available && state.enabled ? state.body : null;
        if (method === "usage_choose") {
          if (state.fail) throw new Error("Save failed");
          state.decisions.push(args.enabled);
          state.enabled = args.enabled;
          state.asked = true;
          return;
        }
        return invoke(method, args);
      };
      if (setup) {
        const wizard = document.querySelector("meowcal-setup");
        wizard.sampleSource = "Welcome";
        wizard.sample = { translatedText: "欢迎", latencyMs: 580 };
        wizard.step = "ready";
      } else {
        localStorage.setItem("meowcal.setupAcknowledged", "true");
        document.querySelector("meowcal-app").controller.publish({ engine: { phase: "ready" } });
      }
    },
    { available, body, setup },
  );
}

const button = (page, name) => page.getByRole("button", { name, exact: true });

for (const language of ["en", "zh-CN"]) {
  test(
    language + " Home asks once and Privacy previews only new opted-in sessions",
    async ({ page }) => {
      await open(page, { language });
      const zh = language === "zh-CN";
      const card = page.locator("meowcal-usage .usage-panel");
      await expect(card).toBeVisible();
      await expect(card).toContainText(zh ? "不含字幕" : "No subtitles");
      await capture(page, language + "-home");
      await button(page, zh ? "暂不分享" : "No thanks").click();
      await expect(card).toHaveCount(0);
      await button(page, zh ? "设置" : "Settings").click();
      await button(page, zh ? "隐私" : "Privacy").click();
      const toggle = page.getByRole("switch", {
        name: zh ? "分享使用统计" : "Share usage statistics",
      });
      await expect(toggle).not.toBeChecked();
      await capture(page, language + "-privacy");
      await button(page, zh ? "查看具体发送内容" : "See exactly what is sent").click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText(zh ? "仅在本机预览" : "Local preview only");
      await expect(dialog).toContainText(zh ? "目前没有待统计" : "No new sessions");
      await expect(dialog.locator("pre")).toHaveCount(0);
      await expect(dialog.locator("dt")).toHaveCount(9);
      await expect(dialog).toContainText(
        zh ? "每种问题每次会话最多计一次" : "Each session counts once per issue",
      );
      await expect(dialog.locator("dd").last()).toContainText(zh ? "没有计时" : "no timing");
      await button(page, zh ? "关闭" : "Close").click();
      expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([false]);
      await toggle.check();
      await button(page, zh ? "查看具体发送内容" : "See exactly what is sent").click();
      await expect(dialog.locator("pre")).toHaveText(body);
      await page.setViewportSize({ width: 800, height: 900 });
      await capture(page, language + "-summary");
      await button(page, zh ? "关闭" : "Close").click();
      await toggle.uncheck();
      expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([false, true, false]);
      await button(page, zh ? "首页" : "Home").click();
      await expect(card).toHaveCount(0);
    },
  );

  test(language + " Setup ends with an optional unchecked switch", async ({ page }) => {
    await open(page, { setup: true, language });
    const toggle = page.getByRole("switch");
    await expect(toggle).toBeVisible();
    await expect(toggle).not.toBeChecked();
    await expect(button(page, language === "en" ? "Open app" : "打开应用")).toBeEnabled();
    await capture(page, language + "-setup");
    await toggle.check();
    await toggle.uncheck();
    expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([true, false]);
  });
}

test("a gated build does not ask and keeps the local preview available", async ({ page }) => {
  await open(page, { available: false });
  await expect(page.locator("meowcal-usage .usage-panel")).toHaveCount(0);
  await button(page, "Settings").click();
  await button(page, "Privacy").click();
  await expect(page.getByRole("switch")).toBeDisabled();
  await expect(page.locator("meowcal-usage")).toContainText("No usage statistics are sent");
  await page.evaluate(() => {
    window.usageTest.body = null;
  });
  await button(page, "See exactly what is sent").click();
  await expect(page.getByRole("dialog")).toContainText("No new sessions");
  expect(await page.evaluate(() => window.usageTest.asked)).toBe(false);
});

test("failed consent writes restore the switch", async ({ page }) => {
  await open(page);
  await button(page, "Share usage statistics").click();
  await button(page, "Settings").click();
  await button(page, "Privacy").click();
  const toggle = page.getByRole("switch");
  await expect(toggle).toBeChecked();
  await page.evaluate(() => {
    window.usageTest.fail = true;
  });
  await toggle.click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t save");
  await expect(toggle).toBeChecked();
});
