import { subtitleCatalog } from "../subtitle-catalog.ts";
import { openOverlay } from "./overlay-fixture.mjs";
import { expect, test as base } from "@playwright/test";

const test = base.extend({
  page: async ({ page }, use) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await use(page);
    expect(errors).toEqual([]);
  },
});

const families = ["sketch", "minimal", "classic"];

// The native selector and capture are mocked; the main page, controller and bridge are real.
async function openMain(
  page,
  region = { x: 100, y: 180, width: 350, height: 100 },
  family = "sketch",
) {
  await page.addInitScript((name) => (window.testFamily = name), family);
  // These tests measure resting geometry, not the screen and dialog transitions.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript((entries) => (window.testCatalog = entries), subtitleCatalog);
  await page.addInitScript((savedRegion) => {
    localStorage.setItem("meowcal.setupAcknowledged", "true");
    localStorage.setItem("meowcal.featureTour.findSubtitles.v1", "1");
    localStorage.setItem("meowcal.featureTour.subtitleAreas.v1", "1");
    const listeners = new Map();
    window.sessionTest = {
      region: savedRegion,
      shortcutMonitor: {
        deviceId: "display-a",
        bounds: { x: 0, y: 0, width: 1600, height: 900 },
        scaleFactor: 1,
      },
      pointerDisplay: "display-a",
      calls: [],
      selection: null,
      running: false,
      failStartup: false,
      shortcuts: {
        config: { enabled: true, selectArea: "Ctrl+Alt+R", startSaved: "Ctrl+Alt+T" },
        selectActive: true,
        savedActive: true,
        selectError: null,
        savedError: null,
        error: null,
      },
      sessionId: 0,
      emit(name, payload) {
        for (const listener of listeners.get(name) ?? []) listener({ payload });
      },
      confirm(region = this.region, startTranslation = true) {
        const selection = this.selection;
        this.selection = null;
        if (region) this.region = region;
        selection.resolve({ requestId: selection.requestId, region, startTranslation });
      },
    };
    window.__TAURI__ = {
      app: { getIdentifier: async () => "com.meowcal.sub.dev" },
      core: {
        async invoke(command, args) {
          const app = window.sessionTest;
          app.calls.push({ command, args });
          if (command === "prepare_translation" && window.sendToOverlay) {
            await window.sendToOverlay("overlay-visibility", true);
            await window.sendToOverlay("overlay-preparing", args);
          }
          if (command === "fail_translation_preparation") {
            await window.sendToOverlay?.("overlay-preparation-failed", args);
            return true;
          }
          if (command === "refresh_engine_status" && app.holdWarm) {
            await new Promise((resolve, reject) => {
              app.finishWarm = (success) =>
                success ? resolve() : reject(new Error("Model unavailable"));
            });
          }
          if (command === "get_settings")
            return {
              autoCheckUpdates: false,
              findSubtitles: false,
              appearance: { family: window.testFamily, origin: "chosen" },
            };
          if (command === "get_translation_shortcuts")
            return window.partialShortcuts ?? app.shortcuts;
          if (command === "set_translation_shortcuts") {
            if (args.config.selectArea === "Alt+8") throw "SELECT_SHORTCUT_IN_USE";
            if (app.defaultTaken && args.config.startSaved === "Ctrl+Alt+T")
              throw "SAVED_SHORTCUT_IN_USE";
            app.shortcuts = {
              config: args.config,
              selectActive: args.config.enabled,
              savedActive: args.config.enabled,
              selectError: null,
              savedError: null,
              error: null,
            };
            return app.shortcuts;
          }
          if (command === "get_subtitle_languages") return window.testCatalog;
          if (command === "get_ocr_languages") return [];
          if (command === "get_capture_region") return app.region;
          if (command === "get_translation_shortcut_target")
            return {
              monitor: { ...app.shortcutMonitor, deviceId: app.pointerDisplay },
              hasSavedArea: !!app.region,
            };
          if (command === "save_settings") app.pointerDisplay = "display-b";
          if (command === "save_settings" && app.saveError) throw app.saveError;
          if (command === "get_display_context")
            return {
              multipleDisplays: false,
              region: app.region,
              lastAreas: !!app.region,
              captureBorder: window.testCaptureBorder === true,
            };
          if (command === "is_translation_running") return app.running;
          if (["get_engine_status", "refresh_engine_status", "make_engine_ready"].includes(command))
            return { phase: "ready" };
          if (command === "request_area_selection")
            return new Promise((resolve) => {
              app.selection = { ...args, resolve };
            });
          if (command === "start_translation") {
            if (app.startError) {
              await window.sendToOverlay?.("overlay-preparation-failed", {
                requestId: args.requestId,
                message: app.startError,
              });
              throw new Error(app.startError);
            }
            app.running = true;
            app.sessionId += 2;
            await window.sendToOverlay?.("overlay-session-started", {
              requestId: args.requestId,
              sessionId: app.sessionId,
              sourceLanguage: "ja-JP",
              targetLanguage: "zh-CN",
            });
            app.emit("subtitle-activity", {
              sessionId: app.sessionId,
              captureId: 0,
              state: "active",
            });
            if (app.failStartup) {
              app.running = false;
              app.emit("capture-status", {
                isError: true,
                message: "Switch to the Compatibility profile to use Windows OCR.",
              });
              app.emit("translation-interrupted", { sessionId: app.sessionId });
            }
          }
          if (command === "check_repair")
            return {
              translation: { state: app.repairState ?? "failed" },
              recognition: { state: "healthy" },
              acceleration: { state: "healthy" },
            };
          if (command === "stop_translation") app.running = false;
        },
      },
      event: {
        async listen(name, callback) {
          if (!listeners.has(name)) listeners.set(name, []);
          listeners.get(name).push(callback);
          return () => {};
        },
        async emit(name, payload) {
          if (window.sendToOverlay) await window.sendToOverlay(name, payload);
          window.sessionTest.emit(name, payload);
        },
      },
    };
  }, region);
  await page.goto("/");
  await expect(
    page.getByRole("button", { name: "Select subtitle area", exact: true }),
  ).toBeEnabled();
  await expect(page.locator(".status-pill, .home-screen .dot, .support-line")).toHaveCount(0);
  await expect(page.locator("#home-title")).not.toBeEmpty();
  await expect(page.locator(".home-description")).toHaveCount(
    region || family === "minimal" ? 0 : 1,
  );
  await expect(page.getByText("Select subtitle area to start")).toHaveCount(0);
}

async function startConfirmed(page) {
  await page.getByRole("button", { name: "Select subtitle area", exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.sessionTest.selection))).toBe(true);
  await page.evaluate(() => window.sessionTest.confirm());
  await expect(page.getByRole("button", { name: "Stop translation", exact: true })).toBeEnabled();
}

test("saved area can start directly while selecting remains available", async ({ page }) => {
  await openMain(page);
  await expect(page.getByRole("button", { name: "Select subtitle area" })).toBeVisible();
  await page.getByRole("button", { name: "Use last areas" }).click();
  await expect(page.getByRole("button", { name: "Stop translation" })).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.sessionTest.calls.some((c) => c.command === "request_area_selection"),
    ),
  ).toBe(false);
});

test("the areas tour waits for a session that translated a line", async ({ page }) => {
  await openMain(page);
  await page.evaluate(() => localStorage.removeItem("meowcal.featureTour.subtitleAreas.v1"));
  const tour = page.locator("dialog.feature-tour");
  const stop = page.getByRole("button", { name: "Stop translation", exact: true });

  await startConfirmed(page);
  await stop.click();
  await expect(page.getByRole("button", { name: "Select subtitle area" })).toBeEnabled();
  await expect(tour).toBeHidden();

  await startConfirmed(page);
  await page.evaluate(() =>
    window.sessionTest.emit("translation-update", {
      sessionId: window.sessionTest.sessionId,
      displayState: "translated",
    }),
  );
  await expect(tour).toBeHidden();
  await stop.click();
  await expect(tour.getByRole("heading")).toHaveText("Subtitles in two places? Add an area");
});

for (const family of families) {
  test(`the first area selection fits the zoomed minimum window in ${family}`, async ({ page }) => {
    await page.setViewportSize({ width: 373, height: 287 });
    await openMain(page, null, family);
    await expect(page.getByRole("button", { name: /^Original subtitles/ })).toBeInViewport({
      ratio: 1,
    });
    await expect(page.getByRole("button", { name: "Select subtitle area" })).toBeInViewport({
      ratio: 1,
    });
  });

  test(`nothing on Home is cut off at 320px in ${family}`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 700 });
    await openMain(page, undefined, family);
    await expect(page.getByRole("button", { name: "Use last areas" })).toBeVisible();
    const cut = await page.locator(".home-screen button").evaluateAll((buttons) =>
      buttons
        .filter((button) => button.checkVisibility())
        .filter(
          (button) =>
            button.getBoundingClientRect().right > window.innerWidth ||
            button.getBoundingClientRect().left < 0,
        )
        .map((button) => button.textContent.trim()),
    );
    expect(cut).toEqual([]);
  });
}

for (const width of [320, 680, 900]) {
  test(`saved area actions fit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await openMain(page, undefined, "classic");
    const buttons = page.locator(".home-actions .primary-button");
    for (const button of await buttons.all()) {
      expect(await button.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
    }
    const select = await page.getByRole("button", { name: "Select subtitle area" }).boundingBox();
    const start = await page.getByRole("button", { name: "Use last areas" }).boundingBox();
    expect(select.x).toBeGreaterThanOrEqual(0);
    expect(start.x + start.width).toBeLessThanOrEqual(width);
    if (width === 680) return;
    if (width === 320) {
      expect(Math.abs(select.width - start.width)).toBeLessThan(1);
      // Stacked, Select comes first and bringing the last areas back follows.
      expect(start.y).toBeGreaterThanOrEqual(select.y + select.height);
    } else {
      // Side by side, selecting is the wider, primary action.
      expect(select.width).toBeGreaterThan(start.width);
      expect(start.y).toBe(select.y);
      // The main button keeps its place on the left in both modes.
      expect(select.x).toBeLessThan(start.x);
    }
  });
}

// The newer themes let the heading breathe; what the user presses stays where it is.
const anchors = (family) =>
  `${family === "classic" ? ".home-title, " : ""}.language-card, .home-actions`;
for (const [family, width] of families.flatMap((name) => [320, 560, 900].map((w) => [name, w]))) {
  test(`${family} Home stays aligned across session and engine states at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 });
    await openMain(page, undefined, family);
    const coordinates = () =>
      page.locator(anchors(family)).evaluateAll((elements) =>
        elements.map((element) => {
          const { x, y, right } = element.getBoundingClientRect();
          // Minimal's buttons end the bar, so their right edge is the one that stays.
          const atEnd = element.matches(".home-bar .home-actions");
          return { x: atEnd ? right : x, y };
        }),
      );
    const baseline = await coordinates();
    const greeting = await page.locator("#home-title").textContent();
    const ocrSettings = await page.evaluate(() => {
      const settings = structuredClone(
        document.querySelector("meowcal-app").controller.current().settings,
      );
      settings.translation.ocr.engine = "windows";
      settings.sourceLanguage = "ko-KR";
      return settings;
    });
    const cases = [
      [{ busy: "loading" }, "Getting things ready"],
      [{ busy: "selecting" }, greeting],
      [{ busy: "warming" }, "Starting translation"],
      [{ busy: "starting" }, "Starting translation"],
      [{ running: true, notice: "Translation started" }, "Subtitles are live"],
      [{ running: true, busy: "stopping" }, "Subtitles are live"],
      [{ notice: "Translation stopped" }, greeting],
      [{ engine: { phase: "notInstalled" } }, "Set up private translation"],
      [{ engine: { phase: "busy" } }, "Waiting for the engine"],
      [{ engine: { phase: "preparing" } }, "Warming up translation"],
      [{ engine: { phase: "error" }, error: "Engine check failed" }, "Translation needs a repair"],
      [{ engine: { phase: "backendUnavailable" } }, "Start the browser backend"],
      [{ settings: ocrSettings, ocrLanguages: [] }, "Install the recognition language"],
    ];
    for (const [patch, title] of cases) {
      await page.evaluate((next) => {
        const controller = document.querySelector("meowcal-app").controller;
        if (next.ocrLanguages) next.ocrLanguages = new Set(next.ocrLanguages);
        controller.publish({
          busy: "idle",
          running: false,
          notice: null,
          error: null,
          engine: { phase: "ready" },
          ...next,
        });
      }, patch);
      await expect(page.locator("#home-title")).toHaveText(title);
      // Another language takes another width in the newer themes.
      if (family !== "classic" && patch.settings) continue;
      expect(await coordinates(), title).toEqual(baseline);
    }
  });
}

for (const [family, box, width] of [
  ["classic", ".home-title", 320],
  ["sketch", ".home-heading", 320],
  ["sketch", ".home-heading", 560],
  ["sketch", ".home-heading", 680],
]) {
  test(`every ${family} greeting fits its reserved lines at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await openMain(page, undefined, family);
    const overflowing = await page.evaluate(async (selector) => {
      const { allGreetings } = await import("/ui/home-greeting.ts");
      const { messages } = await import("/i18n/index.ts");
      const box = document.querySelector(selector);
      const heading = document.querySelector("#home-title");
      const reserved = box.clientHeight;
      const lines = allGreetings.flatMap((line) => [line, messages[line]["zh-CN"]]);
      return lines.filter((line) => {
        heading.textContent = line;
        return heading.offsetHeight > reserved;
      });
    }, box);
    expect(overflowing).toEqual([]);
  });
}

test("a notification leaves the running controls clear in a short window", async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 430 });
  await openMain(page);
  await page.evaluate(() =>
    document.querySelector("meowcal-app").controller.publish({
      running: true,
      notice: "Translation started",
      captureWarning: "Using GDI fallback - video content may not capture correctly",
    }),
  );
  const action = await page.getByRole("button", { name: "Stop translation" }).boundingBox();
  const status = page.locator(".support-line");
  await expect(status).toBeInViewport({ ratio: 1 });
  const line = await status.boundingBox();
  const toast = await page.locator(".toast").boundingBox();
  expect(action.y + action.height).toBeLessThanOrEqual(toast.y);
  expect(line.y + line.height).toBeLessThanOrEqual(toast.y);
});

test("cached crop needs explicit confirmation on every start, even after a long selection", async ({
  page,
}) => {
  await page.clock.install();
  await openMain(page);
  await page.getByRole("button", { name: "Select subtitle area", exact: true }).click();
  await expect(page.locator(".home-screen")).toHaveAttribute("inert", "");
  await page.clock.runFor(20_000);
  expect(
    await page.evaluate(() =>
      window.sessionTest.calls.filter((c) => c.command === "start_translation"),
    ),
  ).toHaveLength(0);
  await page.evaluate(() => window.sessionTest.confirm());
  await expect(page.getByRole("button", { name: "Stop translation", exact: true })).toBeEnabled();
  await page.getByRole("button", { name: "Stop translation", exact: true }).click();
  await page.getByRole("button", { name: "Select subtitle area", exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.sessionTest.selection))).toBe(true);
  await page.evaluate(() => window.sessionTest.confirm(null));
  await expect(
    page.getByRole("button", { name: "Select subtitle area", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText("Select subtitle area to start")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.sessionTest.calls.filter((c) => c.command === "start_translation"),
    ),
  ).toHaveLength(1);
});

const savedArea = { x: 100, y: 180, width: 350, height: 100 };
for (const [family, region] of families.flatMap((name) => [
  [name, null],
  [name, savedArea],
])) {
  test(`selection keeps ${family} Home in place with ${region ? "a saved area" : "no saved area"}`, async ({
    page,
  }) => {
    await openMain(page, region, family);
    const home = page.locator(".home-screen");
    const boxes = () =>
      page.locator("#home-title, .language-card, .home-actions").evaluateAll((elements) =>
        elements.map((element) => {
          const { x, y, width, height } = element.getBoundingClientRect();
          // The buttons that end Minimal's bar are as wide as what they say.
          if (element.matches(".home-bar .home-actions")) return { end: x + width, y, height };
          return { x, y, width, height };
        }),
      );
    const before = await boxes();
    await page.getByRole("button", { name: "Select subtitle area" }).click();
    await expect(home).toHaveAttribute("inert", "");
    await expect(home.locator(".home-action")).toContainText("Confirm in the selector…");
    await expect(home.locator(".home-action")).toBeDisabled();
    await expect(home.locator(".home-action .home-shortcut")).toHaveCount(0);
    expect(
      await home
        .locator(".home-action")
        .evaluate((button) => button.scrollWidth <= button.clientWidth),
    ).toBe(true);
    expect(await boxes()).toEqual(before);
    await page.evaluate(() => window.sessionTest.confirm(null));
    await expect(home).not.toHaveAttribute("inert", "");
    expect(await boxes()).toEqual(before);
  });
}

test("first use confirms and starts without returning for a second Start", async ({ page }) => {
  await openMain(page, null);
  await expect(page.getByRole("button", { name: "Use last areas" })).toHaveCount(0);
  await page.getByRole("button", { name: "Select subtitle area", exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.sessionTest.selection))).toBe(true);
  await page.evaluate(() => window.sessionTest.confirm({ x: 80, y: 200, width: 300, height: 70 }));
  await expect(page.getByRole("button", { name: "Stop translation", exact: true })).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.sessionTest.calls.filter((c) => c.command === "start_translation"),
    ),
  ).toHaveLength(1);
});

test("Start names the Automatic trial while the engine is measured", async ({ page }) => {
  await openMain(page);
  await page.evaluate(() => (window.sessionTest.holdWarm = true));
  await page.getByRole("button", { name: "Use last areas" }).click();
  await expect
    .poll(() => page.evaluate(() => typeof window.sessionTest.finishWarm))
    .toBe("function");
  await expect(page.locator(".home-description")).toHaveText(
    "The first start takes a little longer while the engine warms up.",
  );
  await page.evaluate(() =>
    window.sessionTest.emit("engine-ready-progress", "Automatic trial: 2/3"),
  );
  await expect(page.locator(".home-description")).toHaveText(
    "Testing translation performance · option 2 of 3",
  );
  await page.evaluate(() => window.sessionTest.emit("engine-ready-progress", "Runtime: 35%"));
  await expect(page.locator(".home-description")).toHaveText(
    "Testing translation performance · option 2 of 3",
  );
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("combobox", { name: "App language" }).selectOption("zh-CN");
  await page.getByRole("button", { name: "首页", exact: true }).click();
  await expect(page.locator(".home-description")).toHaveText("正在比较翻译速度 · 方案 2/3");
  await page.evaluate(() => window.sessionTest.finishWarm(true));
  await expect(page.getByRole("button", { name: "停止翻译", exact: true })).toBeEnabled();
});

test("saving an area exits without starting translation", async ({ page }) => {
  await openMain(page, null);
  await page.getByRole("button", { name: "Select subtitle area", exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.sessionTest.selection))).toBe(true);
  await page.evaluate(() =>
    window.sessionTest.confirm({ x: 80, y: 200, width: 300, height: 70 }, false),
  );
  await expect(
    page.getByRole("button", { name: "Select subtitle area", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText("Select subtitle area to start")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.sessionTest.calls.filter((c) => c.command === "start_translation"),
    ),
  ).toHaveLength(0);
});

test("healthy waiting preserves Home's running controls and support text", async ({ page }) => {
  await page.clock.install();
  await openMain(page);
  await startConfirmed(page);
  await page.clock.runFor(5000);
  await page.evaluate(() => {
    const app = window.sessionTest;
    app.emit("subtitle-activity", { sessionId: app.sessionId, captureId: 60, state: "waiting" });
  });
  await expect(page.getByRole("heading", { name: "Subtitles are live" })).toBeVisible();
  await expect(page.locator(".support-line")).toHaveCount(0);
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.locator(".region-row")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Stop translation", exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.sessionTest.running)).toBe(true);
  expect(
    await page.evaluate(() =>
      window.sessionTest.calls.filter((c) => c.command === "request_area_selection"),
    ),
  ).toHaveLength(1);
});

test("Windows 10 explains the capture border once, during the first running session", async ({
  page,
}) => {
  await page.addInitScript(() => (window.testCaptureBorder = true));
  await openMain(page);
  const hint = page.locator(".capture-border-hint");
  await expect(hint).toHaveCount(0);
  await startConfirmed(page);
  await expect(hint).toContainText("Windows 10 shows a yellow border around the screen");
  await hint.getByRole("button", { name: "Got it" }).click();
  await expect(hint).toHaveCount(0);
  await page.getByRole("button", { name: "Stop translation", exact: true }).click();
  await page.getByRole("button", { name: "Use last areas", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop translation", exact: true })).toBeEnabled();
  await expect(hint).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("meowcal.captureBorderHintSeen"))).toBe(
    "1",
  );
});

test("Windows 11 never shows the capture border explanation", async ({ page }) => {
  await openMain(page);
  await startConfirmed(page);
  await expect(page.locator(".capture-border-hint")).toHaveCount(0);
});

test("capture failures remain visible until a healthy report proves recovery", async ({ page }) => {
  await openMain(page);
  await startConfirmed(page);
  await page.evaluate(() => {
    const app = window.sessionTest;
    app.emit("capture-status", { isError: true, message: "Capture is unavailable" });
    app.emit("subtitle-activity", {
      sessionId: app.sessionId - 1,
      captureId: 60,
      state: "waiting",
    });
  });
  await expect(page.getByRole("alert")).toContainText("Capture is unavailable");
  await page.evaluate(() => {
    const app = window.sessionTest;
    app.emit("subtitle-activity", { sessionId: app.sessionId, captureId: 61, state: "waiting" });
  });
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("an interrupted startup preserves its recovery instruction and offers Start again", async ({
  page,
}) => {
  await openMain(page);
  await page.evaluate(() => (window.sessionTest.failStartup = true));
  await page.getByRole("button", { name: "Select subtitle area", exact: true }).click();
  await expect.poll(() => page.evaluate(() => Boolean(window.sessionTest.selection))).toBe(true);
  await page.evaluate(() => window.sessionTest.confirm());
  await expect(page.getByRole("alert")).toContainText("Switch to the Compatibility profile");
  await expect(
    page.getByRole("button", { name: "Select subtitle area", exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole("button", { name: "Stop translation", exact: true })).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await page.evaluate(() => window.sessionTest.emit("translation-exited", { returnHome: true }));
  await expect(
    page.getByRole("button", { name: "Select subtitle area", exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole("alert")).toContainText("Switch to the Compatibility profile");
});

test("exiting from the overlay leaves the main window on its current screen", async ({ page }) => {
  await openMain(page);
  await startConfirmed(page);
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: "Settings", exact: true })
    .click();
  await expect(page.locator("#settings-title")).toBeVisible();
  await page.evaluate(() => {
    window.sessionTest.running = false;
    window.sessionTest.emit("translation-exited", { returnHome: false });
  });
  await expect(page.getByRole("status")).toContainText("Translation stopped");
  await expect(page.locator("#settings-title")).toBeVisible();
  await expect(page.locator(".home-screen")).toHaveCount(0);
});

test("display invalidation stops a running session", async ({ page }) => {
  await openMain(page);
  await startConfirmed(page);
  await page.evaluate(() => {
    window.sessionTest.running = false;
    window.sessionTest.region = null;
    window.sessionTest.emit(
      "display-invalidated",
      "The display changed. Select the subtitle area again.",
    );
  });
  await expect(page.getByRole("alert")).toContainText("The display changed");
  await expect(
    page.getByRole("button", { name: "Select subtitle area", exact: true }),
  ).toBeEnabled();
  await expect(page.getByText("Select subtitle area to start")).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.sessionTest.calls.filter((call) => call.command === "start_translation"),
    ),
  ).toHaveLength(1);
});

test("logging is opt-in and shows the captured-content warning", async ({ page }) => {
  await openMain(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Logs", exact: true }).click();
  const level = page.getByRole("combobox", { name: "Log level", exact: true });
  await expect(level).toHaveValue("basic");
  await expect(page.locator("#logging-privacy")).toContainText("Operational diagnostics only.");
  await level.selectOption("verbose");
  await expect(page.locator("#logging-privacy")).toContainText("Saves captures, OCR images");
  await expect(page.locator("#logging-privacy")).toContainText("Content may be private");
  await expect(page.locator("#logging-privacy")).toContainText("up to about 1 GB of disk space");
  await expect(page.locator("#logging-privacy")).toContainText("deleted after 7 days");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.sessionTest.calls.filter(({ command }) => command === "save_settings").at(-1)?.args
            .settings.logging.level,
      ),
    )
    .toBe("verbose");
  await level.selectOption("off");
  await expect(level).toHaveValue("off");
  await expect(page.locator("#logging-privacy")).toContainText(
    "Saved ones are deleted after 7 days.",
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.sessionTest.calls.filter(({ command }) => command === "save_settings").at(-1)?.args
            .settings.logging.level,
      ),
    )
    .toBe("off");
});

test("Classic writes the keys on the buttons, the newer themes in their tips", async ({ page }) => {
  await openMain(page, undefined, "classic");
  const select = page.getByRole("button", { name: "Select subtitle area", exact: true });
  await expect(select.locator("kbd")).toHaveText("Ctrl+Alt+R");
  await page.evaluate(() => {
    const { controller } = document.querySelector("meowcal-app");
    const { settings } = controller.current();
    controller.publish({
      settings: { ...settings, appearance: { ...settings.appearance, family: "sketch" } },
    });
  });
  await expect(select.locator("kbd")).toHaveCount(0);
  await expect(select).toHaveAttribute("title", "Select subtitle area (Ctrl+Alt+R)");
});

test("native shortcut events use the pointer display and reuse only a valid saved area", async ({
  page,
}) => {
  await openMain(page);
  await expect(
    page.getByRole("button", { name: "Select subtitle area", exact: true }),
  ).toHaveAttribute("aria-keyshortcuts", "Control+Alt+R");
  await expect(page.getByRole("button", { name: "Use last areas", exact: true })).toHaveAttribute(
    "aria-keyshortcuts",
    "Control+Alt+T",
  );
  await page.evaluate(() => window.sessionTest.emit("translation-shortcut-invoked", "continue"));
  const stop = page.getByRole("button", { name: "Stop translation", exact: true });
  await expect(stop).toBeEnabled();
  await expect(stop).toHaveAttribute("aria-keyshortcuts", "Control+Alt+T");
  await expect(stop).toHaveAttribute("title", "Stop translation (Ctrl+Alt+T)");
  expect(
    await page.evaluate(() =>
      window.sessionTest.calls
        .filter(
          (c) => c.command === "prepare_translation" || c.command === "request_area_selection",
        )
        .map((c) => [c.command, c.args]),
    ),
  ).toEqual([
    [
      "prepare_translation",
      {
        requestId: expect.any(String),
        areas: "last",
        shortcutMonitor: {
          deviceId: "display-a",
          bounds: { x: 0, y: 0, width: 1600, height: 900 },
          scaleFactor: 1,
        },
      },
    ],
  ]);
  expect(await page.evaluate(() => window.sessionTest.pointerDisplay)).toBe("display-b");
});

test("continue without a valid region opens the same explicit confirmation flow", async ({
  page,
}) => {
  await openMain(page, null);
  await expect(
    page.getByRole("button", { name: "Select subtitle area", exact: true }),
  ).toHaveAttribute("aria-keyshortcuts", "Control+Alt+R");
  await page.evaluate(() => window.sessionTest.emit("translation-shortcut-invoked", "continue"));
  await expect
    .poll(() => page.evaluate(() => window.sessionTest.selection?.shortcutMonitor?.deviceId))
    .toBe("display-a");
  expect(await page.evaluate(() => window.sessionTest.running)).toBe(false);
  await page.evaluate(() => window.sessionTest.confirm(null, false));
  await expect(
    page.getByRole("button", { name: "Select subtitle area", exact: true }),
  ).toBeEnabled();
});

test("the first close explains the tray, and keeping the app closes the window", async ({
  page,
}) => {
  await openMain(page);
  await page.evaluate(() => {
    window.closes = 0;
    window.TauriBridge.windowControls = { close: async () => void (window.closes += 1) };
    window.sessionTest.emit("explain-tray");
  });
  const notice = page.getByRole("dialog", { name: "Meowcal Sub keeps running" });
  await expect(notice).toContainText("right-click the icon and choose Quit");
  await expect(notice.getByRole("button", { name: "Keep running" })).toBeFocused();
  expect(await notice.evaluate((dialog) => dialog.scrollHeight <= dialog.clientHeight)).toBe(true);
  await notice.getByRole("button", { name: "Keep running" }).click();
  await expect(notice).toBeHidden();
  expect(await page.evaluate(() => window.closes)).toBe(1);

  await page.evaluate(() => window.sessionTest.emit("explain-tray"));
  await notice.getByRole("button", { name: "Quit Meowcal Sub" }).click();
  expect(
    await page.evaluate(() => window.sessionTest.calls.some((call) => call.command === "quit_app")),
  ).toBe(true);
});

test("Select Area in the tray menu draws a new area over a running session", async ({ page }) => {
  await openMain(page);
  await startConfirmed(page);
  await page.evaluate(() => window.sessionTest.emit("tray-request", "selectArea"));
  await expect
    .poll(() => page.evaluate(() => window.sessionTest.selection?.shortcutMonitor?.deviceId))
    .toBe("display-b");
  expect(await page.evaluate(() => window.sessionTest.running)).toBe(false);
  await page.evaluate(() => window.sessionTest.confirm());
  await expect(page.getByRole("button", { name: "Stop translation", exact: true })).toBeEnabled();
});

test("Home and Settings identify the single available shortcut", async ({ page }) => {
  await page.addInitScript(() => {
    window.partialShortcuts = {
      config: { enabled: true, selectArea: "Alt+7", startSaved: "Alt+6" },
      selectActive: false,
      savedActive: true,
      selectError: "SELECT_SHORTCUT_IN_USE",
      savedError: null,
      error: null,
    };
  });
  await openMain(page);
  await expect(page.getByRole("button", { name: "Use last areas", exact: true })).toHaveAttribute(
    "aria-keyshortcuts",
    "Alt+6",
  );
  await expect(
    page.getByRole("button", { name: "Select subtitle area", exact: true }),
  ).not.toHaveAttribute("aria-keyshortcuts", /./);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Shortcuts", exact: true }).click();
  await expect(
    page.getByRole("textbox", { name: "Select subtitle area" }),
  ).toHaveAccessibleDescription(/Alt\+7 is already in use/);
  await expect(page.getByRole("alert")).toHaveText("Alt+7 is already in use.");
  await expect(
    page.getByRole("textbox", { name: "Start with saved area" }),
  ).toHaveAccessibleDescription(/Shortcut active/);
});

test("the shortcuts can be remapped and disabled without replacing an occupied binding", async ({
  page,
}) => {
  await openMain(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Shortcuts", exact: true }).click();
  const input = page.getByRole("textbox", { name: "Select subtitle area", exact: true });
  await expect(input).toHaveValue("Ctrl+Alt+R");
  await expect(input).toHaveCSS("background-image", "none");
  await expect(page.getByText("Press a new shortcut", { exact: true })).not.toHaveCount(0);
  await expect(page.getByText("Press a new shortcut", { exact: true }).first()).toBeHidden();
  await input.click();
  await expect(page.getByText("Press a new shortcut", { exact: true }).first()).toBeVisible();
  for (const key of ["Control", "Shift", "Alt", "Escape", "Tab"]) {
    await input.press(key);
    await expect(page.getByRole("alert")).toHaveCount(0);
  }
  await input.press("F12");
  await expect(page.getByRole("alert")).toContainText("F1–F11");
  await expect(input).toHaveValue("Ctrl+Alt+R");
  const restore = page.getByRole("button", { name: "Restore defaults" });
  await expect(restore).toHaveCount(0);
  await input.press("Alt+8");
  await expect(page.getByRole("alert")).toContainText("Alt+8 is already in use");
  await expect(input).toHaveValue("Ctrl+Alt+R");
  await input.press("Alt+7");
  await expect(input).toHaveValue("Alt+7");
  await page.getByRole("heading", { name: "Global shortcuts" }).click();
  await expect(page.getByText("Press a new shortcut", { exact: true }).first()).toBeHidden();
  const saved = page.getByRole("textbox", { name: "Start with saved area" });
  await saved.press("Alt+6");
  await expect(saved).toHaveValue("Alt+6");
  await page.evaluate(() => {
    window.sessionTest.defaultTaken = true;
  });
  await restore.click();
  await expect(page.getByRole("alert")).toContainText("Ctrl+Alt+T is already in use");
  await expect(input).toHaveValue("Alt+7");
  await expect(saved).toHaveValue("Alt+6");
  await page.evaluate(() => {
    window.sessionTest.defaultTaken = false;
  });
  await restore.click();
  await expect(restore).toHaveCount(0);
  await expect(input).toHaveValue("Ctrl+Alt+R");
  await expect(saved).toHaveValue("Ctrl+Alt+T");
  await page.getByRole("switch", { name: /Enable global shortcuts/ }).uncheck();
  await page.getByRole("button", { name: "Home", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Select subtitle area", exact: true }),
  ).not.toHaveAttribute("aria-keyshortcuts", /./);
});

for (const outcome of [
  "cancel",
  "cancel with Home unloaded",
  "warm failure",
  "capture start failure",
  "start",
]) {
  test(
    "a shortcut shows model preparation in the overlay and handles " + outcome,
    async ({ page, context }) => {
      const overlay = await context.newPage();
      let reserved;
      await overlay.exposeFunction("nativeCancel", async ({ requestId }) => {
        if (reserved !== requestId) return false;
        reserved = undefined;
        await overlay.evaluate(() => window.overlayTest.emit("overlay-visibility", false));
        if (!page.isClosed())
          await page.evaluate(
            (id) => window.sessionTest.emit("translation-preparation-cancelled", { requestId: id }),
            requestId,
          );
        return true;
      });
      await openOverlay(overlay, undefined, "en", true, false);
      await overlay.evaluate(() => window.overlayTest.emit("overlay-visibility", false));
      await page.exposeFunction("sendToOverlay", (name, payload) => {
        if (name === "overlay-preparing") reserved = payload.requestId;
        if (name === "overlay-session-started" || name === "overlay-preparation-failed")
          reserved = undefined;
        return overlay.evaluate(
          ([name, payload]) => window.overlayTest.emit(name, payload),
          [name, payload],
        );
      });
      await openMain(page);
      await page.evaluate((outcome) => {
        window.sessionTest.holdWarm = true;
        if (outcome === "capture start failure")
          window.sessionTest.startError = "The display changed.";
        window.sessionTest.emit("translation-shortcut-invoked", "continue");
      }, outcome);
      const island = overlay.locator("#translation-island");
      await expect(island).toHaveAttribute("data-state", "preparing");
      await expect(overlay.locator("#capture-frames")).toHaveClass(/visible/);
      await expect
        .poll(() => page.evaluate(() => typeof window.sessionTest.finishWarm))
        .toBe("function");
      if (outcome === "cancel with Home unloaded") {
        await page.close();
        await island.getByRole("button", { name: "Cancel" }).click();
        await expect(island).toBeHidden();
        await expect(overlay.locator("#capture-frames")).toHaveClass(/hidden/);
        expect(reserved).toBeUndefined();
        const reopened = await context.newPage();
        await openMain(reopened);
        await expect(
          reopened.getByRole("button", { name: "Use last areas", exact: true }),
        ).toBeEnabled();
        await reopened.close();
        await overlay.close();
        return;
      }
      if (outcome === "cancel") {
        await island.getByRole("button", { name: "Cancel" }).click();
        await expect(
          page.getByRole("button", { name: "Use last areas", exact: true }),
        ).toBeEnabled();
      }
      await page.evaluate(
        (success) => window.sessionTest.finishWarm(success),
        outcome !== "warm failure",
      );
      if (outcome.includes("failure")) {
        await expect(island.getByRole("alert")).toContainText(
          outcome === "warm failure"
            ? "Translation couldn’t start."
            : "The subtitle area is unavailable.",
        );
        await expect(
          island.getByRole("button", {
            name: outcome === "warm failure" ? "Try again" : "Select area",
          }),
        ).toBeEnabled();
      } else if (outcome === "cancel") await expect(island).toBeHidden();
      else await expect(island).toHaveAttribute("data-state", "waiting");
      const calls = await page.evaluate(
        () => window.sessionTest.calls.filter((c) => c.command === "start_translation").length,
      );
      expect(calls).toBe(outcome === "start" || outcome === "capture start failure" ? 1 : 0);
      await overlay.close();
    },
  );
}

test("a settings file that cannot be written does not stop a translation", async ({ page }) => {
  await openMain(page);
  await page.evaluate(() => {
    window.sessionTest.saveError = "SETTINGS_NOT_SAVED: Failed to replace config.json";
  });
  await page.getByRole("button", { name: "Subtitle style" }).click();
  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Not saved: Background.");

  await page.getByRole("button", { name: "Home", exact: true }).click();
  await page.getByRole("button", { name: "Use last areas" }).click();
  await expect(page.getByRole("button", { name: "Stop translation" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Not saved: Background.");

  await page.evaluate(() => (window.sessionTest.saveError = null));
  await page.getByRole("button", { name: "Retry save" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("Home names a language pair that the island could not save", async ({ page }) => {
  await openMain(page);
  await page.getByRole("button", { name: "Use last areas" }).click();
  await expect(page.getByRole("button", { name: "Stop translation" })).toBeVisible();
  await page.evaluate(() => {
    window.sessionTest.saveError = "SETTINGS_NOT_SAVED: Failed to replace config.json";
    window.sessionTest.emit("session-languages-changed", {
      sessionId: 1000,
      sourceLanguage: "ja-JP",
      targetLanguage: "en-US",
      saved: false,
    });
  });
  await expect(page.getByRole("alert")).toContainText("Not saved: Languages.");
  await expect(page.getByRole("button", { name: "Stop translation" })).toBeVisible();
  await page.evaluate(() => (window.sessionTest.saveError = null));
  await page.getByRole("button", { name: "Retry save" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

async function failStart(page, reason = "CORE_ENGINE_START_FAILED: ENGINE_START_FAILED: closed") {
  await openMain(page);
  await page.evaluate((message) => (window.sessionTest.startError = message), reason);
  await page.getByRole("button", { name: "Use last areas" }).click();
  const alert = page.locator(".toast.error");
  await expect(alert).toBeVisible();
  return alert;
}

test("hides raw start codes", async ({ page }) => {
  const alert = await failStart(page);
  await expect(alert.locator(".support-message-text")).toHaveText(
    "The translation engine couldn’t start.",
  );
  await expect(alert.locator(".support-code")).toHaveText("ENGINE_START_FAILED");
});

test("a start without enough free space names it and offers another try", async ({ page }) => {
  const alert = await failStart(
    page,
    "CORE_ENGINE_DISK_SPACE: ENGINE_DISK_SPACE: at least 3.0 GB free is required",
  );
  await expect(alert.locator(".support-message-text")).toHaveText(
    "Setup needs at least 3 GB of free space. Free some up, then try again.",
  );
  await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("keeps start failure on Exit to Home", async ({ page }) => {
  const alert = await failStart(page);
  await page.evaluate(() => window.sessionTest.emit("translation-exited", { returnHome: true }));
  await expect(alert).toBeVisible();
  await expect(page.locator(".toast.notice")).toHaveCount(0);
  await alert.getByRole("button", { name: "Check & Repair" }).click();
  const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  await expect(dialog).toContainText("Check failed");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(alert).toBeVisible();
  await page.evaluate(() => {
    window.sessionTest.repairState = "restored";
    window.sessionTest.emit("check-repair-requested");
  });
  await expect(dialog).toContainText("Repaired");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(alert).toHaveCount(0);
});

test("retry uses the failed start’s areas and clears only on success", async ({ page }) => {
  const alert = await failStart(page, "UNEXPECTED: C:/private/line https://private.invalid");
  await expect(alert.locator(".support-message-text")).toHaveText("Translation couldn’t start.");
  await page.evaluate(() => {
    window.sessionTest.startError = null;
  });
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: "Stop translation" })).toBeEnabled();
  await expect(alert).toHaveCount(0);
});

test("the island’s language action opens the picker for the matching failure", async ({ page }) => {
  const alert = await failStart(page, "INVALID_LANGUAGE_PAIR");
  await page.evaluate(() => {
    const app = window.sessionTest;
    app.emit("translation-exited", { returnHome: true });
    app.emit(
      "start-recovery-requested",
      app.calls.find((c) => c.command === "start_translation").args.requestId,
    );
  });
  await expect(page.locator(".language-panel:popover-open input")).toBeFocused();
  await page.keyboard.press("Escape");
  await alert.getByRole("button", { name: "Dismiss" }).click();
  await expect(alert).toHaveCount(0);
});

test("cancelling area selection keeps the original start failure", async ({ page }) => {
  const alert = await failStart(page, "This selection has expired. Open the area selector again.");
  await alert.getByRole("button", { name: "Select area" }).click();
  await expect
    .poll(() => page.evaluate(() => window.sessionTest.selection?.startTranslation))
    .toBe(true);
  await page.evaluate(() => window.sessionTest.confirm(null, false));
  await expect(alert).toContainText("The subtitle area is unavailable.");
});

test("the reader action downloads the failed source pack", async ({ page }) => {
  const alert = await failStart(page, "packCorrupt");
  await alert.getByRole("button", { name: "Download reader again" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.sessionTest.calls.filter((c) => c.command === "install_source_pack").length,
      ),
    )
    .toBe(1);
  await expect(alert).toHaveCount(0);
});
