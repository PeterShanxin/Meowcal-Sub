import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { subtitleCatalog } from "../subtitle-catalog";
import { defaultSettings } from "../../src/ui/settings-defaults";

test("setup advances after the install command completes", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/wizard.html");
  await toDownloads(page);
  await page.evaluate(() => {
    const original = window.TauriBridge.invoke;
    window.TauriBridge.invoke = (async (command: string, args?: Record<string, unknown>) => {
      // The pair was not changed, so Setup writes nothing over Home's settings.
      if (command === "save_settings") throw new Error("Setup must preserve Home edits");
      if (["wizard_install_engine", "wizard_start_service"].includes(command)) return undefined;
      if (command === "refresh_engine_status") return { phase: "ready", serviceRunning: true };
      if (command === "wizard_test_translation") return { translatedText: "Hello" };
      return original(command, args);
    }) as typeof original;
  });
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Install", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Setup is done" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open app" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Select subtitle area" })).toHaveCount(0);
});

test("setup saves a changed pair onto the latest stored settings only", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/wizard.html");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.getByRole("button", { name: /^Translate into/ }).click();
  await page.getByRole("option", { name: "Japanese", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Translate into/ })).toContainText("Japanese");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const saved = await page.evaluate(async () => {
    const original = window.TauriBridge.invoke;
    const writes: unknown[] = [];
    window.TauriBridge.invoke = (async (command: string, args?: Record<string, unknown>) => {
      // Home changed the theme while Setup was open.
      if (command === "get_settings")
        return {
          ...(await original<Record<string, unknown>>(command, args)),
          appearance: { theme: "aurora" },
        };
      if (command === "save_settings") return void writes.push(args);
      if (command === "wizard_install_engine") return new Promise(() => {});
      return original(command, args);
    }) as typeof original;
    const setup = document.querySelector("meowcal-setup") as unknown as {
      saveLanguages(): Promise<void>;
    };
    await setup.saveLanguages();
    return writes;
  });
  expect(saved).toEqual([
    expect.objectContaining({
      preserveLanguages: false,
      settings: expect.objectContaining({
        sourceLanguage: "zh-CN",
        targetLanguage: "ja-JP",
        appearance: { theme: "aurora" },
      }),
    }),
  ]);
});

test("existing engine shows a completion screen and opens the app", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/wizard.html");
  await page.evaluate(() => {
    const setup = document.querySelector("meowcal-setup") as unknown as {
      reset(existing: boolean): void;
    };
    const original = window.TauriBridge.invoke;
    window.TauriBridge.invoke = (async (command: string, args?: Record<string, unknown>) => {
      if (command === "close_engine_wizard") {
        (window as unknown as { closeArgs: unknown }).closeArgs = args;
        return undefined;
      }
      return original(command, args);
    }) as typeof original;
    setup.reset(true);
  });
  await expect(page.getByRole("heading", { name: "Existing setup detected" })).toBeVisible();
  await expect(page.locator(".setup-sample")).toHaveCount(0);
  await expect(page.locator(".step-indicator")).toHaveCount(0);
  const footer = await page.locator(".wizard-footer").boundingBox();
  const open = await page.getByRole("button", { name: "Open app" }).boundingBox();
  expect(open!.x + open!.width).toBeGreaterThan(footer!.x + footer!.width - 30);
  await page.getByRole("button", { name: "Open app" }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { closeArgs: unknown }).closeArgs))
    .toMatchObject({ modelDownloaded: true });
});

async function toDownloads(page: import("@playwright/test").Page) {
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Choose your languages" })).toBeFocused();
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Review the downloads" })).toBeFocused();
}

async function mockSettings(page: import("@playwright/test").Page) {
  await page.route("**/api/ocr/languages", (route) =>
    route.fulfill({ json: ["zh-Hans-CN", "en-US"] }),
  );
  await page.route("**/api/engine/status", (route) => route.fulfill({ json: { phase: "ready" } }));
  await page.route("**/api/settings", (route) => route.fulfill({ json: defaultSettings }));
}

test("setup ignores a repeated install request while installation is pending", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/wizard.html");
  await toDownloads(page);
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.evaluate(() => {
    const setup = document.querySelector("meowcal-setup") as unknown as {
      beginInstall(): Promise<void>;
    };
    const counter = window as unknown as { installs: number };
    counter.installs = 0;
    const original = window.TauriBridge.invoke;
    window.TauriBridge.invoke = ((command: string, args?: Record<string, unknown>) => {
      if (command === "wizard_install_engine") {
        counter.installs++;
        return new Promise(() => {});
      }
      return original(command, args);
    }) as typeof original;
    void setup.beginInstall();
    void setup.beginInstall();
  });
  const installs = () => page.evaluate(() => (window as unknown as { installs: number }).installs);
  await expect.poll(installs).toBe(1);
  await page.getByRole("heading", { name: "Installing" }).waitFor();
  expect(await installs()).toBe(1);
});

test("setup stays recoverable when initialization fails", async ({ page }) => {
  await mockSettings(page);
  let offline = true;
  await page.route("**/api/settings", (route) =>
    offline ? route.abort() : route.fulfill({ json: defaultSettings }),
  );
  await page.goto("/wizard.html");
  await expect(page.getByRole("alert")).toContainText("Couldn’t load settings");
  await expect(page.getByRole("button", { name: "Continue", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await expect(page.getByRole("alert")).toBeVisible();
  offline = false;
  await page.getByRole("button", { name: "Try again", exact: true }).click();
  await toDownloads(page);
  await expect(page.getByRole("button", { name: "Install", exact: true })).toBeDisabled();
});

test("setup shows one bar for the whole install and what each item is doing", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/wizard.html");
  await page.evaluate(async () => {
    const listeners = new Map<string, (event: { payload: unknown }) => void>();
    window.TauriBridge.event.listen = async (name, callback) => {
      listeners.set(name, callback);
      return () => listeners.delete(name);
    };
    const original = window.TauriBridge.invoke;
    window.TauriBridge.invoke = ((command: string, args?: Record<string, unknown>) => {
      if (command === "wizard_install_engine") return new Promise(() => {});
      return original(command, args);
    }) as typeof original;
    const setup = document.querySelector("meowcal-setup") as unknown as {
      initialize(): Promise<void>;
    };
    await setup.initialize();
    (window as unknown as { emitSetupProgress: (line: string) => void }).emitSetupProgress = (
      line,
    ) => listeners.get("wizard-output")?.({ payload: { line } });
  });
  await toDownloads(page);
  await page.evaluate(() => {
    (document.querySelector("meowcal-setup") as unknown as { downloads: unknown }).downloads = {
      modelBytes: 1_133_080_512,
      runtimeBundled: true,
      runtimeBytes: null,
      verified: false,
      accelerationBytes: 113_000_000,
    };
  });
  const items = page.getByRole("list", { name: "Downloads" }).locator("li[data-item]");
  await expect(items).toHaveCount(3);
  await expect(items.nth(0)).toContainText("Included");
  await expect(items.nth(1)).toContainText("1.13 GB");
  await expect(items.nth(2)).toContainText("Snapdragon NPU acceleration");
  await expect(items.nth(2)).toContainText("113 MB");
  await expect(page.getByRole("heading", { name: "Review the downloads" })).toBeVisible();
  await expect(page.locator(".wizard-lead")).toHaveText("Total download: 1.25 GB");

  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Install", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Installing" })).toBeVisible();
  const row = (id: string) => page.locator(`.setup-item[data-item="${id}"]`);
  await expect(row("runtime")).toHaveAttribute("data-state", "active");
  await expect(row("model")).toHaveAttribute("data-state", "waiting");
  await expect(row("acceleration")).toHaveAttribute("data-state", "waiting");
  const emit = (line: string) =>
    page.evaluate(
      (progress) =>
        (window as unknown as { emitSetupProgress: (line: string) => void }).emitSetupProgress(
          progress,
        ),
      line,
    );
  const now = page.locator(".setup-overall").getByRole("status");
  const bar = page.getByRole("progressbar", { name: "Install progress" });
  const filled = () => bar.evaluate((element) => (element as HTMLProgressElement).value);
  let before = -1;
  for (const [line, step, id, detail] of [
    ["Preparing the bundled translation runtime...", "Preparing the translation engine…", "", ""],
    ["Model: 2%", "Downloading the AI translation model…", "model", "22.7 of 1133.1 MB"],
    ["Model: 42% (ETA: 168s)", "", "model", "475.9 of 1133.1 MB · About 3 min left"],
    [
      "Model download waiting for data.",
      "Waiting for download data…",
      "model",
      "475.9 of 1133.1 MB",
    ],
    ["Model download reconnecting.", "Reconnecting…", "model", "475.9 of 1133.1 MB"],
    ["Verifying the HY-MT model...", "Checking the downloaded file…", "", ""],
    ["Warming up and checking a sample translation...", "Running a test translation…", "", ""],
    ["Acceleration 2/4: 50%", "Downloading acceleration…", "acceleration", "File 2 of 4: 50%"],
    [
      "Automatic trial: 1/2",
      "Finding the fastest way to translate on this PC…",
      "speed",
      "Testing option 1 of 2. The fastest one keeps the translation in step with the video.",
    ],
  ]) {
    await emit(line);
    if (step) await expect(now).toHaveText(step);
    if (id) {
      await expect(row(id)).toHaveAttribute("data-state", "active");
      await expect(row(id).locator("small")).toHaveText(detail);
    }
    expect(await filled(), line).toBeGreaterThanOrEqual(before);
    before = await filled();
  }
  await expect(page.getByRole("progressbar")).toHaveCount(1);
  expect(before).toBeLessThan(100);
  await expect(row("model")).toHaveAttribute("data-state", "done");

  await emit("The existing translation runtime is ready; Snapdragon acceleration is unavailable.");
  await expect(row("acceleration")).toHaveAttribute("data-state", "skipped");
  await expect(row("acceleration")).toContainText("Translation still works.");
});

test("a press on a waiting button leads to what is missing", async ({ page }) => {
  await readerDownloads(page, "ja-JP");
  const install = page.getByRole("button", { name: "Install", exact: true });
  const terms = page.getByRole("checkbox", { name: /I agree/ });
  await expect(install).toBeDisabled();
  await expect(install).toHaveAccessibleDescription("Agree to the terms first.");
  // Playwright waits for a button that says it is disabled; a person does not.
  await install.click({ force: true });
  await expect(terms).toBeFocused();
  await expect(terms).not.toBeChecked();
  await install.focus();
  await page.keyboard.press("Enter");
  await expect(terms).toBeFocused();
  await page.keyboard.press("Space");
  await expect(install).toBeEnabled();
  await expect(page.getByText("Agree to the terms first.")).toHaveCount(0);
});

test("the agreement is shown word for word under its summary", async ({ page }) => {
  await readerDownloads(page, "ja-JP");
  await page.locator(".model-license summary").click();
  await expect(page.locator(".model-terms-short")).toBeInViewport({ ratio: 1 });
  const lines = (text: string | null) => text?.split(/\r?\n/);
  expect(lines(await page.locator(".model-terms pre").textContent())).toEqual(
    lines(readFileSync("licenses/tencent-hy/License.txt", "utf8")),
  );
  await expect(page.locator(".model-terms")).toContainText(
    "The model license excludes use in the European Union, United Kingdom, and South Korea, including use of the model’s outputs in those territories.",
  );
});

async function readerDownloads(
  page: import("@playwright/test").Page,
  sourceLanguage: string,
  installed: string[] = [],
) {
  await mockSettings(page);
  const catalog = structuredClone(subtitleCatalog);
  for (const entry of catalog) {
    for (const reader of entry.readers) {
      if (reader.kind === "pack") reader.installed = installed.includes(reader.id);
    }
  }
  await page.route("**/api/subtitle-languages", (route) => route.fulfill({ json: catalog }));
  await page.route("**/api/settings", (route) =>
    route.fulfill({ json: { ...defaultSettings, sourceLanguage } }),
  );
  await page.goto("/wizard.html");
  await toDownloads(page);
}

test("Setup lists optional readers for a built-in source and omits installed packs", async ({
  page,
}) => {
  await page.setViewportSize({ width: 560, height: 430 });
  await readerDownloads(page, "zh-CN", ["eslav"]);
  const builtIn = page.locator("summary").filter({ hasText: "Built-in subtitle languages (15)" });
  await expect(builtIn).toContainText("No download needed");
  const names = page.locator(".setup-more:not([data-item]) p");
  await expect(names).toBeHidden();
  await builtIn.press("Enter");
  await expect(names).toBeVisible();
  await expect(names).toContainText("Japanese");
  await expect(names).not.toContainText(/Russian|Korean|Arabic/);
  await expect(page.locator(".wizard-lead")).toHaveText("Total download: about 1.13 GB");
  await builtIn.press("Space");
  await expect(names).toBeHidden();
  const toggle = page.getByRole("button", { name: /Extra subtitle packs \(optional\)/ });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("checkbox", { name: "Select all" })).not.toBeChecked();
  await toggle.press("Enter");
  const readers = page.locator("#setup-reader-options");
  await expect(readers.getByRole("checkbox")).toHaveCount(4);
  await expect(readers).not.toContainText("Russian");
  await expect(readers).toContainText("Korean");
  await expect(readers.locator("input:checked")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "Select all" }).check();
  await expect(readers.locator("input:checked")).toHaveCount(4);
  await expect(page.locator(".wizard-lead")).toHaveText("Total download: about 1.17 GB");
  await expect(readers.getByRole("checkbox", { name: "Thai" })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /I agree/ })).toBeInViewport({ ratio: 1 });
  expect(
    await page.locator(".wizard-content").evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
});

test("Setup omits the reader group when all packs are installed", async ({ page }) => {
  await readerDownloads(page, "ru", ["cyrillic", "eslav", "ta", "th", "korean"]);
  await expect(page.getByText("Built-in subtitle languages (15)")).toBeVisible();
  await expect(page.getByRole("button", { name: /Extra subtitle packs \(optional\)/ })).toHaveCount(
    0,
  );
  await expect(page.locator(".wizard-lead")).toHaveText("Total download: about 1.13 GB");
});

test("Setup preselects one shared pack and honors changes across Back", async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 500 });
  await readerDownloads(page, "ru");
  const toggle = page.getByRole("button", { name: /Extra subtitle packs \(optional\)/ });
  await expect(toggle).toContainText("Russian and Ukrainian");
  await toggle.click();
  await expect(page.getByRole("checkbox", { name: /I agree/ })).toBeInViewport({ ratio: 1 });
  await expect(toggle).not.toContainText("Russian and Ukrainian");
  const reader = page.getByRole("checkbox", { name: "Russian and Ukrainian" });
  const all = page.getByRole("checkbox", { name: "Select all" });
  await expect(reader).toBeChecked();
  await expect(page.locator("#setup-reader-options input:checked")).toHaveCount(1);
  await expect(all).toHaveJSProperty("indeterminate", true);
  await expect(page.locator(".wizard-lead")).toHaveText("Total download: about 1.14 GB");
  await reader.uncheck();
  await expect(page.locator(".wizard-lead")).toHaveText("Total download: about 1.13 GB");
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(reader).not.toBeChecked();
  await all.check();
  await expect(page.locator("#setup-reader-options input:checked")).toHaveCount(5);
  await expect(page.locator(".wizard-lead")).toHaveText("Total download: about 1.18 GB");
  await expect(page.locator(".setup-readers")).toContainText("45.1 MB");
  await all.uncheck();
  await expect(page.locator("#setup-reader-options input:checked")).toHaveCount(0);
});

test("retry and skip apply only to the failed pack before continuing the queue", async ({
  page,
}) => {
  await readerDownloads(page, "ru");
  await page.getByRole("checkbox", { name: "Select all" }).check();
  await page.evaluate(() => {
    const original = window.TauriBridge.invoke;
    const calls = ((window as unknown as { calls: string[] }).calls = [] as string[]);
    window.TauriBridge.invoke = (async (command: string, args?: Record<string, unknown>) => {
      if (command === "wizard_install_engine") return void calls.push("engine");
      if (command === "wizard_start_service") return undefined;
      if (command === "install_recognition_pack") {
        calls.push(String(args?.id));
        if (calls.length === 3 || calls.length === 4)
          throw new Error("ENGINE_DOWNLOAD_HTTP: Recognition pack from example.org: 503");
        return undefined;
      }
      if (command === "refresh_engine_status") return { phase: "ready", serviceRunning: true };
      if (command === "wizard_test_translation") return { translatedText: "Hello" };
      return original(command, args);
    }) as typeof original;
  });
  await page.getByRole("checkbox", { name: /I agree/ }).check();
  await page.getByRole("button", { name: "Install", exact: true }).click();
  const row = page.locator('.setup-item[data-state="failed"]');
  await expect(row).toHaveCount(1);
  await expect(page.getByRole("alert")).toContainText("example.org sent no file.");
  await expect(page.locator('.setup-item[data-item="model"]')).toHaveAttribute(
    "data-state",
    "done",
  );
  const ids = await page
    .locator('[data-item^="reader:"]')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-item")?.slice(7)));
  expect(ids).toHaveLength(5);
  await row.getByRole("button", { name: "Retry" }).click();
  await row.getByRole("button", { name: "Skip" }).click();
  await expect(page.getByRole("heading", { name: "Setup is done" })).toBeVisible();
  const calls = await page.evaluate(() => (window as unknown as { calls: string[] }).calls);
  expect(calls).toEqual(["engine", ids[0], ids[1], ids[1], ids[2], ids[3], ids[4]]);
});

test("failed settings edits can be retried and survive reload", async ({ page }) => {
  await page.setViewportSize({ width: 560, height: 430 });
  await mockSettings(page);
  let failSave = true;
  let stored = structuredClone(defaultSettings);
  await page.route("**/api/settings", (route) => {
    if (route.request().method() === "POST") {
      if (failSave) return route.fulfill({ status: 503, json: { error: "Read-only volume" } });
      stored = route.request().postDataJSON();
    }
    return route.fulfill({ json: stored });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Translation", exact: true }).click();
  const translateAll = page.getByRole("switch", { name: /^Translate any text/ });
  await translateAll.check();
  await expect(page.getByRole("alert")).toContainText("Not saved: Translate any text.");
  const message = await page.getByRole("alert").boundingBox();
  const navigation = await page.getByRole("navigation", { name: "Main navigation" }).boundingBox();
  expect(message!.y + message!.height).toBeLessThan(navigation!.y);
  await page.getByRole("button", { name: "About", exact: true }).click({ trial: true });
  failSave = false;
  await page.getByRole("button", { name: "Retry save" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("status")).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Translation", exact: true }).click();
  await expect(translateAll).toBeChecked();
});

test("keyboard navigation enters the newly selected screen", async ({ page }) => {
  await mockSettings(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Subtitle style", exact: true }).press("Enter");
  await expect(page.getByRole("heading", { name: "Subtitle style" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("slider", { name: "Text size" })).toBeFocused();
});

for (const width of [320, 390, 560, 1000]) {
  test(`controls fit at ${width}px and the preview badge stays clear of navigation`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: width === 560 ? 430 : 844 });
    await mockSettings(page);
    await page.goto("/");
    for (const screen of ["Home", "Subtitle style", "Settings"]) {
      await page.getByRole("button", { name: screen, exact: true }).click();
      const overflow = await page.locator("main").evaluate((el) => el.scrollWidth > el.clientWidth);
      expect(overflow).toBe(false);
      const badge = await page.locator("#browser-mode-indicator").boundingBox();
      const nav = await page.getByRole("navigation", { name: "Main navigation" }).boundingBox();
      expect(badge!.y + badge!.height).toBeLessThan(nav!.y);
    }
    await page.goto("/wizard.html");
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    const footer = await page
      .locator(".wizard-footer")
      .evaluate((el) => ({ width: el.clientWidth, scroll: el.scrollWidth }));
    expect(footer.scroll).toBeLessThanOrEqual(footer.width);
  });
}

for (const phase of ["busy", "preparing"]) {
  test(`Settings presents ${phase} neutrally and disables engine actions`, async ({ page }) => {
    await mockSettings(page);
    await page.route("**/api/engine/status", (route) => route.fulfill({ json: { phase } }));
    await page.goto("/");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Engine", exact: true }).click();
    const engine = page.locator(".list-row", { hasText: "Translation engine" });
    await expect(engine.locator(".status-chip")).toHaveCount(0);
    await expect(engine).toContainText(phase === "busy" ? "Busy" : "Preparing");
    await expect(engine).not.toContainText("Needs repair");
    await expect(engine.getByRole("button", { name: "Repair" })).toBeDisabled();
    await expect(engine.getByRole("button", { name: "Test", exact: true })).toBeDisabled();
    if (phase === "busy") {
      await page.getByRole("button", { name: "Home", exact: true }).click();
      await expect(page.getByRole("button", { name: "Start", exact: true })).toHaveCount(0);
    }
  });
}

for (const width of [400, 900]) {
  for (const [phase, label] of [
    ["ready", "Ready"],
    ["error", "Needs repair"],
  ] as const) {
    test(`Settings and About at ${width}px with engine ${phase}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 700 });
      await mockSettings(page);
      await page.route("**/api/engine/status", (route) => route.fulfill({ json: { phase } }));
      await page.goto("/");
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("button", { name: "Engine", exact: true }).click();
      const engine = page.locator(".list-row", { hasText: "Translation engine" });
      await expect(engine.locator("small")).toHaveText(label);
      await expect(engine.locator(".status-chip")).toHaveCount(0);
      await expect(engine.getByRole("button", { name: "Repair" })).toBeVisible();
      await expect(engine.getByRole("button", { name: "Test", exact: true })).toBeEnabled({
        enabled: phase === "ready",
      });
      await page.getByRole("button", { name: "About", exact: true }).click();
      await expect(page.getByRole("button", { name: "About", exact: true })).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(page.getByRole("heading", { name: "Meowcal Sub", level: 2 })).toBeVisible();
      await expect(page.getByRole("link", { name: "Meowcal Sub on GitHub" })).toHaveAttribute(
        "href",
        "https://github.com/PeterShanxin/Meowcal-Sub",
      );
      await page.locator(".about-terms summary").click();
      await expect(page.getByRole("link", { name: "Shanxin Li (@PeterShanxin)" })).toBeVisible();
      await expect(page.getByText(/Not affiliated with/)).toBeVisible();
      await expect(page.getByRole("heading", { name: "Settings", level: 1 })).toBeVisible();
      expect(await page.locator(".page").evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
        true,
      );
    });
  }
}

test("the Settings section list switches content, sits beside the pane, and wraps above it when narrow", async ({
  page,
}) => {
  await mockSettings(page);
  await page.setViewportSize({ width: 680, height: 500 });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const list = page.getByRole("navigation", { name: "Settings sections" });
  const sections = list.getByRole("button");
  await expect(sections).toHaveText([
    "General",
    "Translation",
    "Engine",
    "Privacy",
    "Logs",
    "Help",
    "About",
  ]);
  const current = list.locator('[aria-current="page"]');
  // Help lists the feature guides; each opens its tour.
  await list.getByRole("button", { name: "Help", exact: true }).click();
  await page.getByRole("button", { name: "Watch: Several subtitle areas" }).click();
  const tour = page.locator("dialog.feature-tour");
  await expect(tour.getByRole("heading")).toHaveText("Subtitles in two places? Add an area");
  await expect(tour.locator(".tour-scene")).toBeVisible();
  await tour.getByRole("button", { name: "Skip" }).click();
  await expect(tour).toBeHidden();
  await list.getByRole("button", { name: "General", exact: true }).click();
  await expect(current).toHaveText("General");
  await expect(page.getByRole("combobox", { name: /^App language/ })).toBeVisible();

  await list.getByRole("button", { name: "Translation", exact: true }).click();
  await expect(current).toHaveText("Translation");
  await expect(page.getByRole("switch", { name: /^Translate any text/ })).toBeVisible();
  await expect(page.getByRole("switch", { name: /^Keep names consistent/ })).toBeEnabled();
  await expect(page.getByRole("combobox", { name: /^App language/ })).toHaveCount(0);

  const pane = page.locator(".settings-pane");
  const wide = { list: await list.boundingBox(), pane: await pane.boundingBox() };
  expect(wide.list!.x + wide.list!.width).toBeLessThanOrEqual(wide.pane!.x);

  await page.setViewportSize({ width: 600, height: 500 });
  const narrow = { list: await list.boundingBox(), pane: await pane.boundingBox() };
  expect(narrow.list!.y + narrow.list!.height).toBeLessThanOrEqual(narrow.pane!.y);

  await expect(list.locator(".nav-indicator")).toHaveCount(0);
  await page.evaluate(() => {
    type App = { controller: { publish(patch: unknown): void } };
    (document.querySelector("meowcal-app") as unknown as App).controller.publish({
      update: { kind: "available", version: "0.9.1", notes: "New fixes" },
    });
  });
  await expect(
    list.getByRole("button", { name: /^About/ }).locator(".nav-indicator"),
  ).toBeVisible();
  await expect(list.getByRole("button", { name: /^About/ })).toHaveAccessibleName(
    "About · Update available",
  );
  await expect(
    list.getByRole("button", { name: "Engine", exact: true }).locator(".nav-indicator"),
  ).toHaveCount(0);
  await expect(page.locator(".settings-pane")).toHaveAccessibleName("Translation");
});

test("Home saves its subtitle edit without reverting island and selector edits", async ({
  page,
}) => {
  await mockSettings(page);
  const stored = structuredClone(defaultSettings);
  await page.route("**/api/settings", (route) => {
    if (route.request().method() === "POST") {
      const {
        overlay,
        editedOverlayFields = Object.keys(overlay),
        logging,
      } = route.request().postDataJSON();
      Object.assign(
        stored.overlay,
        Object.fromEntries(editedOverlayFields.map((field: string) => [field, overlay[field]])),
      );
      stored.logging = logging;
    }
    return route.fulfill({ json: stored });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Subtitle style", exact: true }).click();
  const size = page.getByRole("slider", { name: "Text size" });
  await expect(size).toHaveValue("28");
  await size.press("ArrowRight");
  stored.overlay.plateOpacity = 40;
  await expect.poll(() => stored.overlay.fontSize).toBe(29);
  expect(stored.overlay.plateOpacity).toBe(40);

  stored.overlay.showInScreenCapture = true;
  stored.overlay.fontSize = 36;
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Logs", exact: true }).click();
  await page.getByRole("combobox", { name: "Log level" }).selectOption("verbose");
  await expect.poll(() => stored.logging.level).toBe("verbose");
  expect(stored.overlay.showInScreenCapture).toBe(true);
  await page.reload();
  await page.getByRole("button", { name: "Subtitle style", exact: true }).click();
  await expect(size).toHaveValue("36");
  await expect(page.getByRole("slider", { name: "Background opacity" })).toHaveValue("40");
});
