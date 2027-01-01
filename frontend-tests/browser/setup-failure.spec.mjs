import { expect, test } from "@playwright/test";
import { subtitleCatalog } from "../subtitle-catalog.ts";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";
import { setupFailures } from "../setup-failures.ts";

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
    en: /from modelscope\.cn and huggingface\.co\. Check your network/,
    zh: /从 modelscope\.cn 和 huggingface\.co 下载，请检查网络/,
  },
  {
    name: "sign-in-page",
    lines: downloading,
    error:
      "CORE_ENGINE_DOWNLOAD_PAGE: ENGINE_DOWNLOAD_PAGE: Model from huggingface.co: private cause",
    code: "ENGINE_DOWNLOAD_PAGE",
    failedRow: "model",
    en: /need you to sign in/,
    zh: /要先登录/,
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
    en: /engine didn’t start\. Try again/,
    zh: /翻译引擎未能启动.*重试/,
  },
];

const withAcceleration = {
  modelBytes: 1_133_080_512,
  runtimeBundled: true,
  runtimeBytes: null,
  verified: false,
  accelerationBytes: 45_000_000,
};

async function openDownloads(page, { sourceLanguage = "en", size = { width: 680, height: 500 } }) {
  await page.route("**/api/settings", (route) =>
    route.fulfill({
      json: {
        ...defaultSettings,
        uiLanguage: "en",
        sourceLanguage,
        targetLanguage: "zh-CN",
      },
    }),
  );
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
  await page.setViewportSize(size);
  await page.goto("/wizard.html");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
}

async function startInstall(page, locale = "en") {
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.evaluate(
    (locale) => window.TauriBridge.event.emit("ui-language-changed", locale),
    locale,
  );
  const install = locale === "en" ? "Install" : "安装";
  await page.getByRole("button", { name: install, exact: true }).click();
}

test("Setup returns to review if the included model disappeared", async ({ page }) => {
  await openDownloads(page, {});
  await page.evaluate(() => {
    document.querySelector("meowcal-setup").downloads = { modelBytes: 0, runtimeBundled: true };
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    bridge.isBrowserMode = () => false;
    bridge.invoke = async (method, args) => {
      if (method === "wizard_install_engine") {
        window.reviewed = args;
        throw "ENGINE_MODEL_SOURCE_CHANGED";
      }
      if (method === "wizard_downloads") return { modelBytes: 1133080512, runtimeBundled: true };
      return invoke(method, args);
    };
  });
  await expect(page.locator(".wizard-lead")).toContainText("0 MB");
  await startInstall(page);
  await expect(page.locator(".wizard-lead")).toContainText("1.13 GB");
  await expect(page.getByRole("checkbox", { name: /I agree/ })).not.toBeChecked();
  expect(await page.evaluate(() => window.reviewed)).toEqual({ modelIncluded: true });
});

/** `downloads` is what Core reports for this PC; browser mode has none. */
async function failSetup(
  page,
  { lines, error, downloads = null, allReaders = false, size, locale },
) {
  await openDownloads(page, { size });
  await page.evaluate(
    ({ lines, error, downloads }) => {
      document.querySelector("meowcal-setup").downloads = downloads;
      const bridge = window.TauriBridge;
      const invoke = bridge.invoke.bind(bridge);
      bridge.invoke = async (method, params) => {
        if (method !== "wizard_install_engine") return invoke(method, params);
        for (const line of lines) await bridge.event.emit("wizard-output", { line });
        throw error;
      };
    },
    { lines, error, downloads },
  );
  if (allReaders) await page.getByRole("checkbox", { name: "Select all" }).check();
  await startInstall(page, locale);
}

for (const failure of failures) {
  for (const locale of ["en", "zh-CN"]) {
    test(`Setup explains a failure: ${failure.name} in ${locale}`, async ({ page }, testInfo) => {
      await failSetup(page, { ...failure, locale });
      const box = page.locator(".error-box");
      await expect(
        box.getByRole("button", { name: locale === "en" ? "Try again" : "重试" }),
      ).toBeVisible();
      if (pictures)
        await page.screenshot({
          path: testInfo.outputPath(`${pictures}-${locale}-${failure.name}.png`),
          animations: "disabled",
        });
      if (pictures === "before") return;

      await expect(box.locator(".support-message-text")).toHaveText(
        locale === "en" ? failure.en : failure.zh,
      );
      await expect(box.locator(".error-actions .support-code")).toHaveText(failure.code);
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
          `fits ${width} px`,
        ).toBe(true);
      }
    });
  }
}

for (const locale of ["en", "zh-CN"]) {
  test(`Setup says each failure on one line in ${locale}`, async ({ page }) => {
    await openDownloads(page, {});
    await page.evaluate(async (locale) => {
      await window.TauriBridge.event.emit("ui-language-changed", locale);
      document.querySelector("meowcal-setup").step = "install";
    }, locale);
    const text = page.locator(".error-box .support-message-text");
    const wrapped = [];
    for (const [, error, , en, zh] of setupFailures) {
      await page.evaluate((error) => document.querySelector("meowcal-setup").fail(error), error);
      const expected = locale === "en" ? en : zh;
      await expect(text).toHaveText(expected);
      const oneLine = await text.evaluate(
        (element) => element.offsetHeight < 2 * parseFloat(getComputedStyle(element).fontSize),
      );
      if (!oneLine) wrapped.push(expected);
    }
    expect(wrapped).toEqual([]);
  });
}

const longest = {
  lines: downloading,
  error:
    "CORE_ENGINE_DOWNLOAD_PAGE: ENGINE_DOWNLOAD_PAGE: Model from www.modelscope.cn: private cause; ENGINE_DOWNLOAD_PAGE: Model from huggingface.co: private cause",
};

for (const size of [
  { width: 680, height: 500 },
  { width: 560, height: 430 },
]) {
  for (const allReaders of [false, true]) {
    const items = allReaders ? "every item" : "the required items";
    test(`Setup shows the failure and both buttons at ${size.width}x${size.height} with ${items}`, async ({
      page,
    }) => {
      await failSetup(page, { ...longest, downloads: withAcceleration, allReaders, size });
      const box = page.locator(".error-box");
      await expect(box).toContainText("need you to sign in");
      await expect(page.locator(".setup-item")).toHaveCount(allReaders ? 9 : 4);
      await expect(box.getByRole("button", { name: "Try again" })).toBeInViewport({ ratio: 1 });
      await expect(box.getByRole("button", { name: "Copy details" })).toBeInViewport({ ratio: 1 });
    });
  }
}

test("a failed reader download offers its details and leaves retrying to the reader", async ({
  page,
}) => {
  await openDownloads(page, { sourceLanguage: "ru" });
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    bridge.invoke = async (method, params) => {
      if (method === "wizard_install_engine") return;
      if (method === "install_recognition_pack")
        throw "CORE_ENGINE_DISK_SPACE: ENGINE_DISK_SPACE: Recognition pack: the drive is full";
      return invoke(method, params);
    };
  });
  await startInstall(page);
  const box = page.locator(".error-box");
  await expect(box).toContainText("The installation drive is full. Free up some space");
  await expect(box.locator(".support-code")).toHaveText("ENGINE_DISK_SPACE");
  await expect(box.getByRole("button", { name: "Copy details" })).toBeInViewport({ ratio: 1 });
  await expect(box.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(
    page.locator('.setup-item[data-state="failed"]').getByRole("button", { name: "Retry" }),
  ).toBeVisible();
});

test("a reader that failed because Core is gone still leads out of the app", async ({ page }) => {
  await openDownloads(page, { sourceLanguage: "ru" });
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    bridge.invoke = async (method, params) => {
      if (method === "wizard_install_engine") return;
      if (method === "install_recognition_pack")
        throw "CORE_START_FAILED: The system cannot find the file specified. (os error 2)";
      if (method === "wizard_restore_core") throw "CORE_PROGRAM_READ_ONLY: denied";
      return invoke(method, params);
    };
  });
  await startInstall(page);
  await page
    .locator('.setup-item[data-state="failed"]')
    .getByRole("button", { name: "Retry" })
    .click();
  await expect(
    page.locator(".error-box").getByRole("button", { name: "Download Meowcal Sub" }),
  ).toBeVisible();
});

test("trying again reinstalls engine files that are damaged after the install", async ({
  page,
}) => {
  await openDownloads(page, {});
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    window.installs = 0;
    bridge.invoke = async (method, params) => {
      if (method === "wizard_install_engine") return void window.installs++;
      if (method === "wizard_start_service") {
        if (window.installs === 1)
          throw "CORE_CORE_ASSETS_UNVERIFIED: CORE_ASSETS_UNVERIFIED: install or repair is required";
        return;
      }
      if (method === "refresh_engine_status") return { phase: "ready", serviceRunning: true };
      if (method === "wizard_test_translation") return { translatedText: "你好" };
      return invoke(method, params);
    };
  });
  await startInstall(page);
  const box = page.locator(".error-box");
  await expect(box).toContainText("files are damaged. Try again to replace them.");
  await expect(box.locator(".support-code")).toHaveText("CORE_ASSETS_UNVERIFIED");
  await box.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Setup is done" })).toBeVisible();
  expect(await page.evaluate(() => window.installs)).toBe(2);
});

test("Setup puts its Core back when it disappears during the install", async ({ page }) => {
  await openDownloads(page, {});
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    window.calls = [];
    bridge.invoke = async (method, params) => {
      if (method === "wizard_install_engine") {
        window.calls.push(method);
        if (window.calls.length === 1)
          throw "CORE_START_FAILED: The system cannot find the file specified. (os error 2)";
        return;
      }
      if (method === "wizard_restore_core") {
        window.calls.push(method);
        if (window.calls.length === 2) throw "CORE_PROGRAM_REMOVED: virus (os error 225)";
        return;
      }
      if (method === "wizard_start_service") return;
      if (method === "refresh_engine_status") return { phase: "ready", serviceRunning: true };
      if (method === "wizard_test_translation") return { translatedText: "你好" };
      return invoke(method, params);
    };
  });
  await startInstall(page);
  const box = page.locator(".error-box");
  await expect(box).toContainText("files are missing or damaged.");
  await box.getByRole("button", { name: "Repair" }).click();
  await expect(box).toContainText("Security software removed the translation engine.");
  await box.getByRole("button", { name: "Repair" }).click();
  await expect(page.getByRole("heading", { name: "Setup is done" })).toBeVisible();
  expect(await page.evaluate(() => window.calls)).toEqual([
    "wizard_install_engine",
    "wizard_restore_core",
    "wizard_restore_core",
    "wizard_install_engine",
  ]);
});

for (const [code, name, call] of [
  ["CORE_PROGRAM_READ_ONLY", "Download Meowcal Sub", "plugin:opener|open_url"],
  ["CORE_PROGRAM_PACKAGED", "Open Windows Settings", "open_store_repair"],
])
  test(`Setup leads out of the app when it cannot repair itself: ${code}`, async ({ page }) => {
    await openDownloads(page, {});
    await page.evaluate((code) => {
      const bridge = window.TauriBridge;
      const invoke = bridge.invoke.bind(bridge);
      window.opened = [];
      bridge.invoke = async (method, params) => {
        if (method === "wizard_install_engine") throw "CORE_NOT_REGISTERED";
        if (method === "wizard_restore_core") throw `${code}: denied`;
        if (/open_(?:url|store_repair)$/.test(method)) return void window.opened.push(method);
        return invoke(method, params);
      };
    }, code);
    await startInstall(page);
    const box = page.locator(".error-box");
    await box.getByRole("button", { name: "Repair" }).click();
    await box.getByRole("button", { name }).click();
    await expect(box.getByRole("button", { name: "Repair" })).toHaveCount(0);
    expect(await page.evaluate(() => window.opened)).toEqual([call]);
  });

test("Setup repairs its Core when it cannot run, and goes on", async ({ page }) => {
  await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: {} }));
  // A retry during the first catalog request would share its answer.
  const catalogFailed = page.waitForResponse("**/api/subtitle-languages");
  await page.goto("/wizard.html");
  await catalogFailed;
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("Couldn’t load settings");
  await expect(alert.locator(".support-code")).toHaveCount(0);
  await page.evaluate((settings) => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    const listen = bridge.event.listen.bind(bridge.event);
    bridge.event.listen = async (name, handler) => {
      if (name !== "repair-progress") return listen(name, handler);
      window.repairLine = (payload) => handler({ payload });
      return () => {};
    };
    const languages = [
      { tag: "en-US", aliases: [], script: "Latn", englishName: "English" },
      { tag: "ja-JP", aliases: [], script: "Jpan", englishName: "Japanese" },
    ].map((entry) => ({ ...entry, translation: true, canRead: true, readers: [] }));
    let repaired = false;
    bridge.invoke = (method, params) => {
      if (method === "get_settings") return Promise.resolve(settings);
      if (method === "get_subtitle_languages")
        return repaired ? Promise.resolve(languages) : Promise.reject("CORE_NOT_REGISTERED");
      if (method === "wizard_restore_core")
        return new Promise((resolve, reject) => {
          window.finishRepair = (error) => {
            repaired = !error;
            if (error) reject(error);
            else resolve();
          };
        });
      return invoke(method, params);
    };
  }, defaultSettings);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(alert).toContainText("files are missing or damaged.");
  await expect(alert.locator(".support-code")).toHaveText("CORE_NOT_REGISTERED");

  const repair = page.getByRole("button", { name: "Repair", exact: true });
  await repair.click();
  await page.waitForFunction(() => typeof window.finishRepair === "function");
  await page.evaluate(() => window.repairLine("Repair: program"));
  await expect(page.getByRole("button", { name: "Downloading engine…" })).toBeDisabled();
  await page.evaluate(() => window.repairLine("Repair: program 40%"));
  await expect(page.getByRole("button", { name: "Downloading engine: 40%" })).toBeDisabled();
  await page.evaluate(() =>
    window.finishRepair("ENGINE_DOWNLOAD_HTTP: Runtime from github.com: 503"),
  );
  await expect(alert).toContainText("github.com sent no file.");

  await page.evaluate(() => (window.finishRepair = undefined));
  await repair.click();
  await page.waitForFunction(() => typeof window.finishRepair === "function");
  await page.evaluate(() => window.finishRepair());
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeEnabled();
  await expect(alert).toHaveCount(0);
});

for (const size of [
  { width: 680, height: 500 },
  { width: 560, height: 430 },
]) {
  test(`welcome keeps both retry and Core repair readable at ${size.width}x${size.height}`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**/api/**", (route) => route.fulfill({ status: 503, json: {} }));
    await page.goto("/wizard.html");
    const welcome = page.locator(".wizard-welcome");
    const alert = welcome.getByRole("alert");
    await expect(alert).toContainText("Couldn’t load settings");
    const retry = welcome.getByRole("button", { name: "Try again", exact: true });
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(retry).toBeInViewport({ ratio: 1 });
    if (process.env.MEOWCAL_USAGE_SCREENSHOTS)
      await page.screenshot({
        path: `${process.env.MEOWCAL_USAGE_SCREENSHOTS}/welcome-settings-error-${size.width}.png`,
        animations: "disabled",
      });
    await page.evaluate((settings) => {
      const bridge = window.TauriBridge;
      const invoke = bridge.invoke.bind(bridge);
      bridge.invoke = (method, params) => {
        if (method === "get_settings") return Promise.resolve(settings);
        if (method === "get_subtitle_languages") return Promise.reject("CORE_NOT_REGISTERED");
        return invoke(method, params);
      };
    }, defaultSettings);
    await retry.click();
    await expect(alert).toContainText("files are missing or damaged.");
    await expect(alert).toBeInViewport({ ratio: 1 });
    await expect(welcome.getByRole("button", { name: "Repair", exact: true })).toBeInViewport({
      ratio: 1,
    });
    expect(await welcome.evaluate((node) => node.scrollWidth)).toBeLessThanOrEqual(size.width);
    if (process.env.MEOWCAL_USAGE_SCREENSHOTS)
      await page.screenshot({
        path: `${process.env.MEOWCAL_USAGE_SCREENSHOTS}/welcome-core-error-${size.width}.png`,
        animations: "disabled",
      });
  });
}
