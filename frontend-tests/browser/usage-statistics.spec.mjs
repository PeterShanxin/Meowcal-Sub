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
        localStorage.setItem("meowcal.featureTour.findSubtitles.v1", "1");
        localStorage.setItem("meowcal.featureTour.subtitleAreas.v1", "1");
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
      await expect(card.locator(".usage-heading strong")).toHaveText(
        zh ? "愿意帮我们改进妙影吗？" : "Help improve Meowcal Sub?",
      );
      await expect(card).toContainText(
        zh ? "分享语言、耗时等统计" : "Share language and timing stats",
      );
      await expect(card).toContainText(
        zh ? "不含字幕、译文或截图" : "No subtitles, translations or screenshots",
      );
      await expect(card).toContainText(zh ? "开发者球球" : "Pretty please?");
      const bannerGap = () =>
        page
          .locator(".app-nav")
          .evaluate(
            (nav) =>
              nav.getBoundingClientRect().top -
              document.querySelector(".home-screen .usage-panel").getBoundingClientRect().bottom,
          );
      await expect.poll(bannerGap).toBeCloseTo(16, 0);
      await page.setViewportSize({ width: 880, height: 720 });
      await expect.poll(bannerGap).toBeCloseTo(16, 0);
      await page.setViewportSize({ width: 680, height: 500 });
      const disclosure = await card.locator("#usage-disclosure").innerText();
      await capture(page, language + "-home");
      const details = button(page, zh ? "统计详情" : "Usage details");
      await details.press("Enter");
      const preview = page.getByRole("dialog");
      await expect(preview).toContainText(
        zh ? "日语字幕经常识别失败" : "recognition errors in Japanese",
      );
      await expect(preview).toContainText(
        zh ? "设备标识或个人信息" : "device IDs or personal data",
      );
      await expect(preview).toContainText(zh ? "每天最多" : "once a day");
      await expect(preview.locator("dt")).toHaveCount(9);
      await capture(page, language + "-details");
      await page.keyboard.press("Escape");
      await expect(preview).toBeHidden();
      expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
      await button(page, zh ? "暂不" : "No thanks").click();
      await expect(card).toHaveCount(0);
      await button(page, zh ? "设置" : "Settings").click();
      await button(page, zh ? "隐私" : "Privacy").click();
      const toggle = page.getByRole("switch", {
        name: zh ? "愿意帮我们改进妙影吗？" : "Help improve Meowcal Sub?",
      });
      await expect(toggle).not.toBeChecked();
      const note = page.locator(".usage-invite");
      await expect(note).toHaveCount(0);
      await expect(page.locator("#usage-disclosure")).toHaveText(disclosure);
      await capture(page, language + "-privacy");
      await button(page, zh ? "统计详情" : "Usage details").click();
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
      await expect(note).toHaveCount(0);
      await button(page, zh ? "统计详情" : "Usage details").click();
      await expect(dialog.locator("pre")).toHaveText(body);
      await page.setViewportSize({ width: 800, height: 900 });
      await capture(page, language + "-summary");
      await button(page, zh ? "关闭" : "Close").click();
      await toggle.uncheck();
      await expect(note).toHaveCount(0);
      expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([false, true, false]);
      await button(page, zh ? "首页" : "Home").click();
      await expect(card).toHaveCount(0);
    },
  );

  test(language + " Setup ends with an optional unchecked switch", async ({ page }) => {
    await open(page, { setup: true, language });
    const toggle = page.getByRole("switch");
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAccessibleName(
      language === "zh-CN" ? "愿意帮我们改进妙影吗？" : "Help improve Meowcal Sub?",
    );
    await expect(toggle).toHaveAccessibleDescription(
      language === "zh-CN" ? /分享语言/ : /Share language/,
    );
    await expect(toggle).not.toBeChecked();
    await expect(button(page, language === "en" ? "Open app" : "打开应用")).toBeEnabled();
    await expect(page.locator(".usage-actions .usage-invite")).toBeVisible();
    await page.locator(".usage-faces").click();
    await expect(toggle).not.toBeChecked();
    expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
    await capture(page, language + "-setup");
    await toggle.check();
    await expect(page.locator(".usage-invite")).toHaveCount(0);
    await toggle.uncheck();
    expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([true, false]);
  });
}

test("six decorative faces honor both motion preferences without moving the choices", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page);
  const faces = page.locator(".usage-faces");
  await expect(faces).toHaveAttribute("aria-hidden", "true");
  const share = button(page, "Agree");
  const placement = () =>
    share.evaluate((el) => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight]);
  const before = await placement();
  const animationStates = () =>
    faces.evaluate((el) =>
      el.getAnimations({ subtree: true }).map((animation) => animation.playState),
    );
  await expect.poll(animationStates).toEqual(Array(6).fill("running"));
  await expect(page.locator(".usage-invite button")).toHaveCount(0);
  await faces.click();
  await expect(share).not.toBeFocused();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect.poll(animationStates).toEqual([]);
  await page.evaluate(() => (document.documentElement.dataset.reduceMotion = "true"));
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expect.poll(animationStates).toEqual([]);
  expect(await placement()).toEqual(before);
  expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
});

for (const language of ["en", "zh-CN"]) {
  for (const setup of [true, false]) {
    const surface = setup ? "setup" : "home";
    test(language + " compact " + surface + " keeps the invitation optional", async ({ page }) => {
      await open(page, { setup, language });
      await page.setViewportSize({ width: 560, height: 430 });
      const preview = button(page, language === "en" ? "Usage details" : "统计详情");
      await expect(preview).toBeVisible();
      await capture(page, language + "-" + surface + "-compact");
      await expect(preview).toBeInViewport({ ratio: 1 });
      const hint = page.locator(".usage-reassurance");
      await expect(hint).toHaveText(
        language === "en" ? "Turn off anytime in Settings." : "可随时在设置中关闭",
      );
      await expect(hint).toBeInViewport({ ratio: 1 });
      if (!setup) {
        const decline = button(page, language === "en" ? "No thanks" : "暂不");
        const accept = button(page, language === "en" ? "Agree" : "同意");
        await expect(decline).toBeInViewport({ ratio: 1 });
        await expect(accept).toBeInViewport({ ratio: 1 });
        // Read both rectangles in one frame while the screen is entering.
        const sizes = await page
          .locator(".usage-actions .secondary-button")
          .evaluateAll((buttons) =>
            buttons.map((button) => {
              const { y, height, width } = button.getBoundingClientRect();
              return [y, height, width];
            }),
          );
        expect(sizes).toHaveLength(2);
        expect(sizes[0]).toEqual(sizes[1]);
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
  await expect(page.locator(".usage-invite")).toHaveCount(0);
  await expect(page.locator("meowcal-usage")).toContainText("No usage statistics are sent");
  await page.evaluate(() => {
    window.usageTest.body = null;
  });
  await button(page, "Usage details").click();
  await expect(page.getByRole("dialog")).toContainText("No new sessions");
  expect(await page.evaluate(() => window.usageTest.asked)).toBe(false);
});

test("failed consent writes restore the switch", async ({ page }) => {
  await open(page);
  await button(page, "Agree").click();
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
