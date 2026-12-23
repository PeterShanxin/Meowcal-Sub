import { expect, test } from "@playwright/test";
import { subtitleCatalog } from "../subtitle-catalog.ts";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";

// Run this spec on two commits, first with "before", for comparable pictures.
const pictures = process.env.MEOWCAL_SUPPORT_SCREENSHOTS;

const downloading = ["Model: 34%"];
const checking = [
  "HY-MT model already downloaded.",
  "Warming up and checking a sample translation...",
];

const failures = [
  {
    name: "no-network",
    lines: downloading,
    error:
      "CORE_ENGINE_DOWNLOAD_REQUEST: ENGINE_DOWNLOAD_REQUEST: Model from www.modelscope.cn: private cause; ENGINE_DOWNLOAD_REQUEST: Model from huggingface.co (redirected to cas-bridge.xethub.hf.co): private cause",
    code: "ENGINE_DOWNLOAD_REQUEST",
    failedRow: "model",
    en: /translation model from www\.modelscope\.cn and huggingface\.co\. Check your connection/,
    zh: /www\.modelscope\.cn 和 huggingface\.co 下载翻译模型.*网络连接/,
  },
  {
    name: "sign-in-page",
    lines: downloading,
    error:
      "CORE_ENGINE_DOWNLOAD_PAGE: ENGINE_DOWNLOAD_PAGE: Model from huggingface.co: private cause",
    code: "ENGINE_DOWNLOAD_PAGE",
    failedRow: "model",
    en: /huggingface\.co.*sign in/,
    zh: /huggingface\.co.*先登录/,
  },
  {
    name: "disk-full",
    lines: downloading,
    error: "CORE_ENGINE_DISK_SPACE: ENGINE_DISK_SPACE: the drive is full",
    code: "ENGINE_DISK_SPACE",
    failedRow: "model",
    en: /drive is full\. Free up/,
    zh: /安装盘已经满了/,
  },
  {
    name: "engine-start",
    lines: checking,
    error: "CORE_ENGINE_START_FAILED: ENGINE_START_FAILED: C:\\private\\llama-server.exe",
    code: "ENGINE_START_FAILED",
    failedRow: "runtime",
    en: /engine could not start\. Try again/,
    zh: /翻译引擎未能启动.*重试/,
  },
];

async function failSetup(page, { lines, error }) {
  await page.route("**/api/settings", (route) =>
    route.fulfill({
      json: {
        ...defaultSettings,
        uiLanguage: "en",
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
      },
    }),
  );
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
  await page.setViewportSize({ width: 680, height: 500 });
  await page.goto("/wizard.html");
  for (let i = 0; i < 2; i++)
    await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.evaluate(
    ({ lines, error }) => {
      const bridge = window.TauriBridge;
      const invoke = bridge.invoke.bind(bridge);
      bridge.invoke = async (method, params) => {
        if (method !== "wizard_install_engine") return invoke(method, params);
        for (const line of lines) await bridge.event.emit("wizard-output", { line });
        throw error;
      };
    },
    { lines, error },
  );
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Install", exact: true }).click();
}

for (const failure of failures) {
  test(`Setup explains a failure: ${failure.name}`, async ({ page }, testInfo) => {
    await failSetup(page, failure);
    const box = page.locator(".error-box");
    for (const locale of ["en", "zh-CN"]) {
      await page.evaluate(
        (locale) => window.TauriBridge.event.emit("ui-language-changed", locale),
        locale,
      );
      await page.setViewportSize({ width: 680, height: 500 });
      await expect(
        box.getByRole("button", { name: locale === "en" ? "Try again" : "重试" }),
      ).toBeVisible();
      if (pictures)
        await page.screenshot({
          path: testInfo.outputPath(`${pictures}-${locale}-${failure.name}.png`),
          animations: "disabled",
        });
      if (pictures === "before") continue;

      await expect(box.locator(".support-message-text")).toHaveText(
        locale === "en" ? failure.en : failure.zh,
      );
      await expect(box.locator(".support-code")).toHaveText(failure.code);
      await expect(box).not.toContainText(/private|xethub/);
      await expect(page.locator('.setup-item[data-state="failed"]')).toHaveCount(1);
      await expect(page.locator('.setup-item[data-state="failed"]')).toHaveAttribute(
        "data-item",
        failure.failedRow,
      );
      for (const width of [680, 360]) {
        await page.setViewportSize({ width, height: 650 });
        expect(
          await box.evaluate((element) =>
            [document.documentElement, element, ...element.querySelectorAll("*")]
              .filter((part) => part instanceof HTMLElement)
              .every((part) => part.scrollWidth <= part.clientWidth + 1 || !part.clientWidth),
          ),
          `${locale} fits ${width} px`,
        ).toBe(true);
      }
    }
  });
}
