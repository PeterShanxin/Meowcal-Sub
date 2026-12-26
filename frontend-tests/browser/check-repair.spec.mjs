import { expect, test } from "@playwright/test";

test("repair checks locally, offers only needed downloads and retries a failed transfer", async ({
  page,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    bridge.isBrowserMode = () => false;
    window.repairRequests = [];
    bridge.invoke = (method, params) => {
      if (method !== "check_repair") return invoke(method, params);
      window.repairRequests.push(params.allowDownload);
      const states = ["needsDownload", "failed", "restored"];
      return Promise.resolve({
        translation: { state: states[window.repairRequests.length - 1] },
        acceleration: { state: "notInstalled" },
        recognition: { state: "healthy" },
      });
    };
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  await expect(dialog).toContainText("Download needed");
  expect(await page.evaluate(() => window.repairRequests)).toEqual([false]);
  await dialog.getByRole("button", { name: "Download needed files" }).click();
  await expect(dialog).toContainText("Check failed");
  await expect(
    dialog.locator("dt").filter({ hasText: "Text recognition" }).locator(".."),
  ).toContainText("Ready");
  await dialog.getByRole("button", { name: "Retry download" }).click();
  await expect(dialog).toContainText("Repaired");
  expect(await page.evaluate(() => window.repairRequests)).toEqual([false, true, true]);
});

test("repair shows measured file progress, clears it during a trial, and reports elapsed time", async ({
  page,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const originalListen = bridge.event.listen.bind(bridge.event);
    const originalInvoke = bridge.invoke.bind(bridge);
    bridge.isBrowserMode = () => false;
    bridge.event.listen = async (name, handler) => {
      if (name !== "repair-progress") return originalListen(name, handler);
      window.repairFrame = (payload) => handler({ payload });
      return () => {};
    };
    bridge.invoke = (name, args) =>
      name === "check_repair"
        ? new Promise((resolve) => {
            window.finishRepair = () =>
              resolve({
                translation: { state: "healthy" },
                acceleration: { state: "healthy" },
                recognition: { state: "healthy" },
              });
          })
        : originalInvoke(name, args);
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  await page.waitForFunction(() => typeof window.finishRepair === "function");
  await page.evaluate(() => {
    window.repairFrame("Repair: ocrDone");
    window.repairFrame("Repair: model 45%");
  });
  await expect(dialog.getByRole("progressbar")).toHaveAttribute("value", "45");
  await expect(dialog).toContainText("Verifying the translation model");
  await expect(dialog.locator("li").filter({ hasText: "Text recognition" })).toContainText(
    "Checked",
  );
  await page.evaluate(() => {
    window.repairFrame("Repair: acceleration");
    window.repairFrame("Repair: start");
    window.repairFrame("Automatic trial: 2/3");
  });
  await expect(dialog.getByRole("progressbar")).not.toHaveAttribute("value", /.+/);
  await expect(dialog).toContainText("option 2 of 3");
  await expect(dialog.locator("time")).toHaveText(/Elapsed 0:0[1-9]/);
  await page.evaluate(() => {
    window.repairFrame("Repair: sample");
    window.finishRepair();
  });
  await expect(dialog).toContainText("Check complete.");
  await expect(dialog.getByRole("progressbar")).toHaveCount(0);
});

test("a skipped acceleration offer stays installable in Repair and retries without reinstalling other files", async ({
  page,
}) => {
  // The layout checks below measure the dialog at rest, not while it grows in.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    bridge.isBrowserMode = () => false;
    const profile = {
      offer: false,
      canDownload: true,
      downloadBytes: 112588240,
      canCalibrate: true,
      selected: null,
    };
    window.repairActions = [];
    let attempts = 0;
    bridge.invoke = async (name, args) => {
      if (name === "automatic_profile") {
        if (args?.action === "download") {
          window.repairActions.push("install");
          if (++attempts === 1) throw new Error("offline");
          profile.canDownload = false;
        }
        return { ...profile };
      }
      if (name === "check_repair") {
        window.repairActions.push(args.allowDownload);
        return {
          translation: { state: "healthy" },
          acceleration: { state: profile.canDownload ? "notInstalled" : "healthy" },
          recognition: { state: "healthy" },
        };
      }
      return invoke(name, args);
    };
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  const install = dialog.getByRole("button", { name: "Install acceleration (108 MiB)" });
  await expect(install).toBeVisible();
  await page.evaluate(() => window.TauriBridge.event.emit("ui-language-changed", "zh-CN"));
  const localized = page.getByRole("dialog", { name: "检查与修复" });
  const optional = localized.getByText("可选 · 尚未安装", { exact: true });
  const localizedInstall = localized.getByRole("button", { name: /安装加速组件/ });
  const ready = localized.getByText("已就绪", { exact: true }).first();
  await expect(localizedInstall).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const statusBounds = await optional.boundingBox();
  const installBounds = await localizedInstall.boundingBox();
  const readyBounds = await ready.boundingBox();
  const centerY = ({ y, height }) => y + height / 2;
  expect(Math.abs(centerY(statusBounds) - centerY(installBounds))).toBeLessThanOrEqual(1);
  expect(statusBounds.x + statusBounds.width).toBeLessThan(installBounds.x);
  expect(
    Math.abs(installBounds.x + installBounds.width - readyBounds.x - readyBounds.width),
  ).toBeLessThanOrEqual(1);
  await page.evaluate(() => window.TauriBridge.event.emit("ui-language-changed", "en"));
  await expect(install).toBeVisible();
  expect(await page.evaluate(() => window.repairActions)).toEqual([false]);
  await install.click();
  await expect(dialog.getByRole("alert")).toContainText("installation did not finish");
  await install.click();
  await expect(install).toHaveCount(0);
  await expect(
    dialog.locator("dt").filter({ hasText: "Hardware acceleration" }).locator(".."),
  ).toContainText("Ready");
  expect(await page.evaluate(() => window.repairActions)).toEqual([
    false,
    "install",
    "install",
    false,
  ]);
});

test("installing a recognition language in Repair updates the language list used by Home", async ({
  page,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  await page.evaluate(() => {
    const app = document.querySelector("meowcal-app");
    const settings = structuredClone(app.snapshot.settings);
    settings.sourceLanguage = "ko-KR";
    settings.translation.ocr.engine = "windows";
    app.controller.publish({ settings, ocrLanguages: new Set(["en-US"]) });
    const bridge = window.TauriBridge;
    const original = bridge.invoke.bind(bridge);
    bridge.isBrowserMode = () => false;
    let installed = false;
    bridge.invoke = async (name, args) => {
      if (name === "get_settings") return settings;
      if (name === "get_ocr_languages") return installed ? ["en-US", "ko-KR"] : ["en-US"];
      if (name === "install_ocr_language") {
        if (args.languageTag !== "ko-KR") throw new Error("Wrong language");
        installed = true;
        return;
      }
      if (name === "check_repair")
        return {
          translation: { state: "healthy" },
          acceleration: { state: "healthy" },
          recognition: { state: installed ? "healthy" : "needsLanguage" },
        };
      return original(name, args);
    };
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  await dialog.getByRole("button", { name: "Install recognition language" }).click();
  await expect(dialog).toContainText("Check complete.");
  await dialog.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => document.querySelector("meowcal-app").snapshot.ocrLanguages.has("ko-KR")),
    )
    .toBe(true);
  await expect(page.getByRole("heading", { name: "Install the recognition language" })).toHaveCount(
    0,
  );
});

test("a failed repair says the next step and hands the problem to feedback", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    bridge.isBrowserMode = () => false;
    window.previewed = [];
    const busy = "CORE_ASSETS_BUSY: another Core process is using the installation";
    const answers = [
      { translation: { state: "failed", detail: busy }, recognition: { state: "healthy" } },
      {
        translation: { state: "failed", detail: "ENGINE_START_FAILED: closed" },
        recognition: { state: "healthy" },
      },
      new Error("CORE_REQUEST_TIMEOUT: no answer"),
      {
        translation: { state: "failed", detail: "CORE_NOT_REGISTERED" },
        recognition: { state: "failed", detail: "CORE_NOT_REGISTERED" },
      },
    ];
    bridge.invoke = (method, params) => {
      if (method === "feedback_preview") {
        window.previewed.push(params.faultCode);
        return Promise.resolve(null);
      }
      if (method !== "check_repair") return invoke(method, params);
      const answer = answers.shift();
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve({ acceleration: { state: "unchecked" }, ...answer });
    };
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  const again = dialog.getByRole("button", { name: "Try again" });
  await expect(dialog.getByRole("status")).toHaveText(
    "Another Meowcal app is using the engine. Close it or restart this PC.",
  );
  await again.click();
  const restart = "Restart this PC and check again. If it still fails, report the problem.";
  await expect(dialog.getByRole("status")).toHaveText(restart);
  // The check itself can fail too.
  await again.click();
  await expect(dialog.getByRole("alert")).toHaveText(restart);
  await again.click();
  await expect(dialog.getByRole("status")).toHaveText(
    "App files are missing or changed. Reinstall Meowcal Sub.",
  );
  // Another try cannot help, so the window leads to the installer.
  await expect(again).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Download Meowcal Sub" })).toBeVisible();

  await page.evaluate(() => (window.previewed = []));
  await dialog.getByRole("button", { name: "Report this problem" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.locator("meowcal-feedback .feedback-dialog")).toBeVisible();
  expect(await page.evaluate(() => window.previewed)).toEqual(["CORE_NOT_REGISTERED"]);
});

test("one press on Home repairs an engine whose program is damaged", async ({ page }) => {
  await page.goto("/");
  await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const originalListen = bridge.event.listen.bind(bridge.event);
    const invoke = bridge.invoke.bind(bridge);
    bridge.isBrowserMode = () => false;
    bridge.event.listen = async (name, handler) => {
      if (name !== "repair-progress") return originalListen(name, handler);
      window.repairFrame = (payload) => handler({ payload });
      return () => {};
    };
    window.repairRequests = [];
    bridge.invoke = (method, params) => {
      if (method === "plugin:opener|open_url") {
        window.opened = params.url;
        return Promise.resolve();
      }
      if (method === "refresh_engine_status")
        return window.repaired
          ? Promise.resolve({ phase: "ready", serviceRunning: true })
          : Promise.reject("CORE_NOT_REGISTERED");
      if (method !== "check_repair") return invoke(method, params);
      window.repairRequests.push(params.allowDownload);
      return new Promise((resolve, reject) => {
        window.failRepair = reject;
        window.finishRepair = () => {
          window.repaired = true;
          resolve({
            translation: { state: "restored" },
            acceleration: { state: "notInstalled" },
            recognition: { state: "healthy" },
          });
        };
      });
    };
    document.querySelector("meowcal-app").controller.publish({ engine: { phase: "error" } });
  });
  await expect(page.locator("#home-description")).toHaveText(
    "Your settings are safe. Repair checks and restores the engine.",
  );
  await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  await page.waitForFunction(() => typeof window.finishRepair === "function");
  await page.evaluate(() => window.repairFrame("Repair: program 62%"));
  await expect(dialog.getByRole("progressbar")).toHaveAttribute("value", "62");
  await expect(dialog).toContainText("Downloading engine…");

  await page.evaluate(() => window.failRepair("CORE_PROGRAM_READ_ONLY: denied (os error 5)"));
  await expect(dialog.getByRole("alert")).toContainText("Reinstall with the .exe installer");
  await expect(dialog.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Download Meowcal Sub" }).click();
  await expect
    .poll(() => page.evaluate(() => window.opened))
    .toBe("https://meowcal.shanxin.dev/#download");
  await dialog.getByRole("button", { name: "Close" }).click();

  await page.evaluate(() => (window.finishRepair = undefined));
  await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  await page.waitForFunction(() => typeof window.finishRepair === "function");
  await page.evaluate(() => window.finishRepair());
  await expect(dialog).toContainText("Repaired");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: "Check & Repair", exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.repairRequests)).toEqual([false, false]);
});
