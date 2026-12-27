import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";
import { subtitleCatalog } from "../subtitle-catalog.ts";

const body = JSON.stringify(
  JSON.parse(
    readFileSync(new URL("../../services/feedback/usage-example.v3.json", import.meta.url), "utf8"),
  ),
);

async function capture(page, name) {
  const folder = process.env.MEOWCAL_USAGE_SCREENSHOTS;
  if (folder) {
    await page.screenshot({ path: join(folder, name + ".png"), animations: "disabled" });
  }
}

async function open(
  page,
  { available = true, language = "en", setup = false, legacy = false, optedOut = false } = {},
) {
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
    ({ available, body, setup, legacy, optedOut }) => {
      // Use the real surfaces, but no native data, consent storage or network.
      document.querySelector("#browser-mode-indicator")?.remove();
      const bridge = window.TauriBridge;
      const invoke = bridge.invoke.bind(bridge);
      bridge.isBrowserMode = () => false;
      const state = (window.usageTest = {
        decisions: [],
        fail: false,
        asked: optedOut,
        enabled: legacy && !optedOut,
        installation_consent: false,
        body,
      });
      bridge.invoke = async (method, args) => {
        if (method === "automatic_profile") return null;
        if (method === "usage_status") {
          const ask = available && !state.asked && args.prompt;
          return {
            available,
            ask,
            enabled: state.enabled,
            installation_consent: state.installation_consent,
          };
        }
        if (method === "usage_notice_shown") {
          if (!state.asked) {
            state.asked = true;
            state.enabled = true;
            state.installation_consent = true;
          }
          return state.enabled && state.installation_consent;
        }
        if (method === "usage_preview") return available && state.enabled ? state.body : null;
        if (method === "usage_choose") {
          if (state.fail) throw new Error("Save failed");
          state.decisions.push(args.enabled);
          state.enabled = args.enabled;
          state.installation_consent = args.enabled;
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
    { available, body, setup, legacy, optedOut },
  );
}

const button = (page, name) => page.getByRole("button", { name, exact: true });

for (const language of ["en", "zh-CN"]) {
  const zh = language === "zh-CN";
  const name = zh ? "帮助改进妙影" : "Help improve Meowcal Sub";
  test(language + " Home notification is dismiss-only", async ({ page }) => {
    await open(page, { language });
    const card = page.locator(".usage-notice");
    await expect(card).toBeVisible();
    await expect(card).toBeInViewport({ ratio: 1 });
    await expect(card.getByRole("button")).toHaveCount(1);
    await expect(card).toContainText(
      zh ? "账号或硬件标识" : "account details or hardware identifiers",
    );
    await capture(page, language + "-home");
    await button(page, zh ? "知道了" : "Got it").click();
    await expect(card).toHaveCount(0);
    expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
    await button(page, zh ? "设置" : "Settings").click();
    await button(page, zh ? "隐私" : "Privacy").click();
    const toggle = page.getByRole("switch", { name });
    await expect(toggle).toBeChecked();
    await expect(page.locator("#usage-exclusions")).toContainText(
      zh ? "账号或硬件标识" : "account or hardware IDs",
    );
    const privacy = await page.locator("#usage-exclusions").boundingBox();
    const details = await button(page, zh ? "统计详情" : "Usage details").boundingBox();
    const disclosure = await page.locator("#usage-disclosure").boundingBox();
    expect(privacy.y).toBeGreaterThan(disclosure.y);
    expect(privacy.height).toBeLessThan(20);
    expect(disclosure.height).toBeLessThan(20);
    expect(Math.abs(privacy.y + privacy.height - details.y - details.height)).toBeLessThan(2);
    expect(details.x).toBeGreaterThan(privacy.x);
    await capture(page, language + "-privacy");
    await button(page, zh ? "统计详情" : "Usage details").click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByText(zh ? "仅分享使用统计" : "Only usage statistics are shared"),
    ).toBeVisible();
    await expect(dialog.locator(".usage-category-list")).toContainText(
      zh ? "每月更换" : "changes monthly",
    );
    await expect(dialog.locator(".usage-retention")).toContainText(
      zh ? "长期保留汇总数字" : "keeps aggregate totals long term",
    );
    await expect(dialog.locator("pre")).not.toBeVisible();
    await capture(page, language + "-details");
    const raw = dialog.locator(".usage-raw");
    await raw.locator("summary").click();
    await expect(raw).toHaveAttribute("open", "");
    await expect(dialog.locator("pre")).toBeVisible();
    await expect(dialog.locator("pre")).toHaveText(body);
    await capture(page, language + "-details-expanded");
    await button(page, zh ? "关闭" : "Close").click();
    await toggle.uncheck();
    await button(page, zh ? "统计详情" : "Usage details").click();
    await expect(dialog.locator(".usage-raw")).not.toHaveAttribute("open", "");
    await expect(dialog.locator("pre")).toHaveCount(0);
    await button(page, zh ? "关闭" : "Close").click();
    expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([false]);
  });

  test(language + " setup is a concise notice without a switch", async ({ page }) => {
    await open(page, { setup: true, language });
    const note = page.locator(".usage-setup-notice");
    await expect(note).toBeVisible();
    await expect(note).toContainText(
      zh ? "账号或硬件标识" : "account details or hardware identifiers",
    );
    await expect(note).toContainText(
      zh ? "使用统计默认开启" : "Usage statistics are on by default",
    );
    await expect(page.getByRole("switch", { name })).toHaveCount(0);
    await expect(button(page, zh ? "打开应用" : "Open app")).toBeEnabled();
    await capture(page, language + "-setup");
    await expect.poll(() => page.evaluate(() => window.usageTest.enabled)).toBe(true);
    expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
  });

  test(language + " legacy on gets a single notice", async ({ page }) => {
    await open(page, { language, legacy: true });
    await expect(page.locator(".usage-notice")).toBeVisible();
    await button(page, zh ? "知道了" : "Got it").click();
    await button(page, zh ? "设置" : "Settings").click();
    await button(page, zh ? "隐私" : "Privacy").click();
    await expect(page.getByRole("switch", { name })).toBeChecked();
    expect(await page.evaluate(() => window.usageTest.installation_consent)).toBe(true);
    await capture(page, language + "-privacy-legacy");
  });

  test(language + " legacy off is preserved", async ({ page }) => {
    await open(page, { language, optedOut: true });
    await expect(page.locator(".usage-notice")).toHaveCount(0);
    await button(page, zh ? "设置" : "Settings").click();
    await button(page, zh ? "隐私" : "Privacy").click();
    await expect(page.getByRole("switch", { name })).not.toBeChecked();
  });

  test(language + " compact notice and setup stay usable", async ({ page }) => {
    await open(page, { language, setup: true });
    await page.setViewportSize({ width: 560, height: 430 });
    await expect(page.locator(".usage-setup-notice")).toBeInViewport();
    await expect(button(page, zh ? "统计详情" : "Usage details")).toBeInViewport();
    await capture(page, language + "-setup-compact");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(560);
  });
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
  await page.getByRole("dialog").locator(".usage-raw summary").click();
  await expect(page.getByRole("dialog")).toContainText("No new sessions");
  expect(await page.evaluate(() => window.usageTest.asked)).toBe(false);
});

test("failed consent writes restore the switch", async ({ page }) => {
  await open(page);
  await button(page, "Got it").click();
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
