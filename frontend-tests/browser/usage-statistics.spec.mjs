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
  await page.route("**/api/capture-region", (route) => route.fulfill({ json: null }));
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
      await expect(card).toContainText(
        zh
          ? "字幕原文、译文、截图、设备标识或个人信息"
          : "translations, screenshots, device IDs or personal data",
      );
      await expect(card).toContainText(zh ? "开发者球球了" : "from the developer");
      await capture(page, language + "-home");
      const purpose = button(page, zh ? "这些统计有什么用？" : "How does this help?");
      await purpose.press("Enter");
      await expect(purpose).toHaveAttribute("aria-expanded", "true");
      await expect(page.locator("#usage-purpose")).toContainText(
        zh ? "日语字幕经常识别失败" : "fails on Japanese subtitles",
      );
      await capture(page, language + "-details");
      await purpose.press("Space");
      await expect(page.locator("#usage-purpose")).toBeHidden();
      expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
      await button(page, zh ? "暂不分享" : "No thanks").click();
      await expect(card).toHaveCount(0);
      await button(page, zh ? "设置" : "Settings").click();
      await button(page, zh ? "隐私" : "Privacy").click();
      const toggle = page.getByRole("switch", {
        name: zh ? "分享使用统计" : "Share usage statistics",
      });
      await expect(toggle).not.toBeChecked();
      await expect(page.locator(".usage-invite")).toHaveCount(0);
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
    await expect(page.locator(".usage-invite")).toBeVisible();
    await capture(page, language + "-setup");
    await toggle.check();
    await toggle.uncheck();
    expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([true, false]);
  });
}

test("decorative faces pause independently and honor both motion preferences", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  const faces = page.locator(".usage-faces");
  await expect(faces).toHaveAttribute("aria-hidden", "true");
  const share = button(page, "Share usage statistics");
  const placement = () =>
    share.evaluate((el) => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight]);
  const before = await placement();
  const animationStates = () =>
    faces.evaluate((el) =>
      el.getAnimations({ subtree: true }).map((animation) => animation.playState),
    );
  await expect.poll(animationStates).toEqual(["running", "running", "running"]);
  await button(page, "Pause emoticons").press("Enter");
  await expect.poll(animationStates).toEqual(["paused", "paused", "paused"]);
  await button(page, "Resume emoticons").press("Enter");
  await expect.poll(animationStates).toEqual(["running", "running", "running"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(animationStates).toEqual([]);
  await expect(page.locator(".usage-motion")).toBeHidden();
  await page.evaluate(() => (document.documentElement.dataset.reduceMotion = "true"));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(animationStates).toEqual([]);
  await expect(page.locator(".usage-motion")).toBeHidden();
  expect(await placement()).toEqual(before);
  expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
});

for (const language of ["en", "zh-CN"]) {
  for (const setup of [true, false]) {
    const surface = setup ? "setup" : "home";
    test(language + " compact " + surface + " keeps the invitation optional", async ({ page }) => {
      await open(page, { setup, language });
      await page.setViewportSize({ width: 560, height: 430 });
      const preview = button(
        page,
        language === "en" ? "See exactly what is sent" : "查看具体发送内容",
      );
      await expect(preview).toBeVisible();
      await capture(page, language + "-" + surface + "-compact");
      await expect(preview).toBeInViewport({ ratio: 1 });
      if (!setup) {
        const decline = button(page, language === "en" ? "No thanks" : "暂不分享");
        const accept = button(page, language === "en" ? "Share usage statistics" : "分享使用统计");
        await expect(decline).toBeInViewport({ ratio: 1 });
        await expect(accept).toBeInViewport({ ratio: 1 });
        expect((await decline.boundingBox()).y).toEqual((await accept.boundingBox()).y);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(560);
      expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
    });
  }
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
