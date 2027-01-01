import { expect, test } from "@playwright/test";

async function openSelector(
  page,
  scale = 2,
  correlated = false,
  uiLanguage = "en",
  savedRegion = null,
  showInScreenCapture = false,
  multipleDisplays = false,
) {
  await page.addInitScript(
    ({ dpi, correlated, uiLanguage, savedRegion, showInScreenCapture, multipleDisplays }) => {
      const listeners = new Map();
      window.selectorTest = {
        calls: [],
        failure: null,
        request: correlated ? { requestId: "request-17", startTranslation: true } : null,
        multipleDisplays,
        emit(name, payload) {
          for (const callback of listeners.get(name) ?? []) callback({ payload });
        },
      };
      Object.defineProperty(window, "screenX", { value: -1560 });
      Object.defineProperty(window, "screenY", { value: -260 });
      window.__TAURI__ = {
        core: {
          async invoke(command, args) {
            window.selectorTest.calls.push({ command, args });
            if (command === "get_selector_snapshot")
              return { selectionId: 17, width: 3120, height: 2080, imageUrl: "" };
            if (command === "get_capture_region") return savedRegion;
            if (command === "get_settings")
              return { uiLanguage, overlay: { showInScreenCapture, fontSize: 28 } };
            if (command === "save_settings") {
              if (window.selectorTest.failure) throw window.selectorTest.failure;
              showInScreenCapture = args.overlayEdit.value;
            }
            if (command === "get_area_selection_request") return window.selectorTest.request;
            if (command === "get_display_context")
              return { multipleDisplays: window.selectorTest.multipleDisplays, region: null };
            if (
              ["set_capture_region", "complete_area_selection"].includes(command) &&
              window.selectorTest.failure
            )
              throw window.selectorTest.failure;
          },
        },
        event: {
          async listen(name, callback) {
            listeners.set(name, [...(listeners.get(name) ?? []), callback]);
            return () => {};
          },
          async emit() {},
        },
        webview: { getCurrentWebview: () => ({ setBackgroundColor: async () => {} }) },
        window: {
          getCurrentWindow: () => ({
            scaleFactor: async () => dpi,
            setFocus: async () => {},
            hide: async () => {},
          }),
        },
      };
    },
    { dpi: scale, correlated, uiLanguage, savedRegion, showInScreenCapture, multipleDisplays },
  );
  await page.goto("/selector.html");
  await expect.poll(() => page.locator("body").getAttribute("tabindex")).toBe("-1");
}

for (const scale of [1, 1.25, 1.5, 2]) {
  test(`selector saves local coordinates at ${scale}x with a negative desktop origin`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1000, height: 700 });
    await openSelector(page, scale);
    await page.mouse.move(100, 200);
    await page.mouse.down();
    await page.mouse.move(700, 280);
    await page.mouse.up();
    await expect(page.locator("#selection-box")).toHaveCSS("left", "100px");
    await expect(page.locator("#selection-box")).toHaveCSS("top", "200px");
    const confirm = page.getByRole("button", { name: "Use this area" });
    await expect(confirm).toHaveCSS("outline-style", "none");
    await confirm.click();
    expect(
      await page.evaluate(
        () => window.selectorTest.calls.find((c) => c.command === "set_capture_region")?.args,
      ),
    ).toEqual({ x: 100, y: 200, width: 600, height: 80, scaleFactor: scale, selectionId: 17 });
  });
}

test("a saved area opens without a ring and Tab gives confirmation a visible ring", async ({
  page,
}) => {
  await openSelector(page, 1, true, "en", { x: 100, y: 200, width: 320, height: 80 });
  const confirm = page.getByRole("button", { name: "Confirm and start" });
  await expect(confirm).toBeVisible();
  await expect(confirm).toHaveCSS("outline-style", "none");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
  await expect(confirm).toHaveCSS("outline-style", "solid");
});

test("Enter confirms a mouse selection after keyboard focus was on Cancel", async ({ page }) => {
  await openSelector(page, 1, true);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.mouse.move(100, 200);
  await page.mouse.down();
  await page.mouse.move(420, 280);
  await page.mouse.up();
  await expect(page.getByRole("button", { name: "Confirm and start" })).toHaveCSS(
    "outline-style",
    "none",
  );
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.selectorTest.calls.find((call) => call.command === "complete_area_selection")
            ?.args,
      ),
    )
    .toMatchObject({ region: { x: 100, y: 200, width: 320, height: 80 }, startTranslation: true });
});

test("reopening the selector replaces its token and clears an unavailable screenshot", async ({
  page,
}) => {
  await openSelector(page);
  await page.evaluate(() =>
    window.selectorTest.emit("selector-background-snapshot", {
      selectionId: 18,
      width: 3120,
      height: 2080,
      imageUrl: "",
    }),
  );
  await expect(page.locator("#desktop-snapshot")).not.toHaveAttribute("src");
  await page.keyboard.press("Enter");
  await expect(page.locator("#confirm-btn")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.selectorTest.calls.find((c) => c.command === "set_capture_region")?.args
            .selectionId,
      ),
    )
    .toBe(18);
});

test("a display change explains the failure and Cancel leaves the area uncommitted", async ({
  page,
}) => {
  await openSelector(page);
  await page.evaluate(() => {
    window.selectorTest.failure = "The display changed. Select the subtitle area again.";
  });
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await expect(page.locator("#selector-error")).toHaveText(
    "The display changed. Select the subtitle area again.",
  );
  await page.keyboard.press("Escape");
  await expect
    .poll(() =>
      page.evaluate(
        () => window.selectorTest.calls.filter((c) => c.command === "close_area_selector").length,
      ),
    )
    .toBe(1);
});

test("session confirmation carries both the request identity and display selection token", async ({
  page,
}) => {
  await openSelector(page, 1.5, true);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Confirm and start" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.selectorTest.calls.find((call) => call.command === "complete_area_selection")
            ?.args,
      ),
    )
    .toEqual({
      requestId: "request-17",
      selectionId: 17,
      region: {
        x: Math.round(page.viewportSize().width * 0.2),
        y: Math.round(page.viewportSize().height * 0.75),
        width: Math.round(page.viewportSize().width * 0.6),
        height: Math.max(40, Math.round(page.viewportSize().height * 0.1)),
      },
      scaleFactor: 1.5,
      startTranslation: true,
    });
  expect(
    await page.evaluate(() =>
      window.selectorTest.calls.filter((call) => call.command === "set_capture_region"),
    ),
  ).toHaveLength(0);
});

test("Cancel during session confirmation sends no replacement crop", async ({ page }) => {
  await openSelector(page, 2, true);
  await page.keyboard.press("Enter");
  await expect(page.locator("#cancel-btn kbd")).toHaveText("Esc");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.selectorTest.calls.find((call) => call.command === "complete_area_selection")
            ?.args,
      ),
    )
    .toEqual({ requestId: "request-17", region: null });
  expect(
    await page.evaluate(() =>
      window.selectorTest.calls.filter((call) => call.command === "set_capture_region"),
    ),
  ).toHaveLength(0);
});

test("Save and exit submits the area without requesting translation", async ({ page }) => {
  await openSelector(page, 2, true);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Save and exit" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.selectorTest.calls.find((c) => c.command === "complete_area_selection")?.args,
      ),
    )
    .toMatchObject({ requestId: "request-17", startTranslation: false, selectionId: 17 });
});

test("Exit cancels without an area", async ({ page }) => {
  await openSelector(page, 2, true);
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Exit", exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.selectorTest.calls.find((c) => c.command === "complete_area_selection")?.args,
      ),
    )
    .toEqual({ requestId: "request-17", region: null });
});

for (const [language, hint] of [
  ["en", ["Arrow keys", "Move", "Shift + arrow keys", "Resize"]],
  ["zh-CN", ["方向键", "移动", "Shift + 方向键", "调整大小"]],
]) {
  test(`arrow keys fit the box to the subtitles and the ${language} hint says so`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await openSelector(page, 1, true, language);
    await page.keyboard.press("Enter");
    const bar = page.locator("#instructions");
    for (const words of hint) await expect(bar.getByText(words, { exact: true })).toBeVisible();
    const { x, width } = await bar.boundingBox();
    expect(x).toBeGreaterThanOrEqual(24);
    expect(x + width).toBeLessThanOrEqual(1000);

    const box = page.locator("#selection-box");
    const before = await box.boundingBox();
    for (const key of ["ArrowDown", "ArrowDown", "ArrowRight", "Shift+ArrowLeft"])
      await page.keyboard.press(key);
    await page.keyboard.press("Shift+ArrowUp");
    const after = { x: before.x + 8, y: before.y + 16, width: before.width - 8 };
    expect(await box.boundingBox()).toEqual({ ...after, height: before.height - 8 });

    await page.keyboard.press("Enter");
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.selectorTest.calls.find((c) => c.command === "complete_area_selection")?.args,
        ),
      )
      .toMatchObject({ region: { ...after, height: before.height - 8 }, startTranslation: true });
  });
}

test("every selector button shows a ring when Tab reaches it", async ({ page }) => {
  await openSelector(page, 1, true);
  await page.keyboard.press("Enter");
  const names = ["Confirm and start", "Redraw", "Save and exit", "Exit"];
  for (const name of names) {
    const button = page.getByRole("button", { name, exact: true });
    await expect(button).toBeFocused();
    await expect(button).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Tab");
  }
  await page.locator("#confirm-btn").focus();
  await page.keyboard.press("Shift+Tab");
  const cancel = page.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toBeFocused();
  await expect(cancel).toHaveCSS("outline-style", "solid");
});

test("selector actions fit a narrow screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 500 });
  await openSelector(page, 1, true);
  await page.keyboard.press("Enter");
  const buttons = page.locator("#action-buttons");
  const bar = await buttons.boundingBox();
  expect(bar.x).toBeGreaterThanOrEqual(0);
  expect(bar.x + bar.width).toBeLessThanOrEqual(320);
  for (const name of ["Confirm and start", "Redraw", "Save and exit", "Exit"]) {
    await expect(buttons.getByRole("button", { name, exact: true })).toBeVisible();
  }
});

async function barAndBox(page) {
  const bar = await page.locator("#action-buttons").boundingBox();
  const box = await page.locator("#selection-box").boundingBox();
  return { bar, box };
}

// 1280x720 is also a 1920x1080 display at 150% scaling.
for (const viewport of [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
]) {
  test(`the buttons follow the selection in every direction at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize(viewport);
    await openSelector(page, 1, true, "en", { x: 400, y: 300, width: 300, height: 60 });
    const attached = async () => {
      const { bar, box } = await barAndBox(page);
      expect(bar.x).toBeCloseTo(box.x, 0);
      expect(bar.y).toBeCloseTo(box.y + box.height + 12, 0);
      return box;
    };
    await attached();

    await page.mouse.move(550, 330);
    await page.mouse.down();
    for (const [x, y] of [
      [750, 330],
      [750, 430],
      [250, 430],
      [250, 230],
    ]) {
      await page.mouse.move(x, y);
      const box = await attached();
      expect(box.x).toBeCloseTo(x - 150, 0);
      expect(box.y).toBeCloseTo(y - 30, 0);
    }
    await page.mouse.up();
    await attached();

    const west = await page.locator('.resize-handle[data-position="w"]').boundingBox();
    await page.mouse.move(west.x + 12, west.y + 12);
    await page.mouse.down();
    await page.mouse.move(west.x + 92, west.y + 12);
    const narrowed = await attached();
    expect(narrowed.width).toBeCloseTo(220, 0);
    await page.mouse.up();
  });

  test(`the buttons stay on screen beside a small box in each corner at ${viewport.width}px`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize(viewport);
    await openSelector(page, 1, true, "en", { x: 400, y: 300, width: 40, height: 40 });
    let from = [420, 320];
    for (const [x, y] of [
      [0, 0],
      [viewport.width, 0],
      [viewport.width, viewport.height],
      [0, viewport.height],
    ]) {
      await page.mouse.move(...from);
      await page.mouse.down();
      await page.mouse.move(x, y, { steps: 4 });
      await page.mouse.up();
      const { bar, box } = await barAndBox(page);
      expect(bar.x).toBeGreaterThanOrEqual(0);
      expect(bar.y).toBeGreaterThanOrEqual(0);
      expect(bar.x + bar.width).toBeLessThanOrEqual(viewport.width);
      expect(bar.y + bar.height).toBeLessThanOrEqual(viewport.height);
      const gap = y === 0 ? bar.y - (box.y + box.height) : box.y - (bar.y + bar.height);
      expect(gap).toBeCloseTo(12, 0);
      from = [box.x + box.width / 2, box.y + box.height / 2];
    }
  });
}

test("a drag to the bottom edge moves the buttons above only on release and clicks none", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 1280, height: 720 });
  await openSelector(page, 1, true, "en", { x: 400, y: 300, width: 300, height: 60 });
  await page.mouse.move(420, 330);
  await page.mouse.down();
  const tops = [];
  for (const y of [560, 620, 680, 700]) {
    await page.mouse.move(420, y);
    tops.push((await barAndBox(page)).bar.y);
  }
  expect(tops).toEqual([...tops].sort((a, b) => a - b));
  const { bar } = await barAndBox(page);
  expect(bar.y + bar.height).toBeCloseTo(708, 0);
  const pointer = [bar.x + 20, bar.y + bar.height / 2];
  await page.mouse.move(...pointer);
  await expect(page.locator("#action-buttons")).toHaveCSS("pointer-events", "none");
  expect(await page.locator("#action-buttons button:hover").count()).toBe(0);
  await page.mouse.up();

  const released = await barAndBox(page);
  expect(released.bar.y + released.bar.height).toBeCloseTo(released.box.y - 12, 0);
  await expect(page.locator("#action-buttons")).toHaveCSS("pointer-events", "auto");
  expect(
    await page.evaluate(() =>
      window.selectorTest.calls.filter((c) => c.command === "complete_area_selection"),
    ),
  ).toHaveLength(0);

  await page.getByRole("button", { name: "Confirm and start" }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.selectorTest.calls.find((c) => c.command === "complete_area_selection")?.args,
      ),
    )
    .toMatchObject({ region: released.box, startTranslation: true });
});

test("wider button labels after a language change stay on screen", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openSelector(page, 1, true, "zh-CN", { x: 1200, y: 300, width: 60, height: 60 });
  await expect(page.getByRole("button", { name: "确认并开始" })).toBeVisible();
  await page.evaluate(() => window.selectorTest.emit("ui-language-changed", "en"));
  await expect(page.getByRole("button", { name: "Confirm and start" })).toBeVisible();
  await expect
    .poll(async () => {
      const { bar } = await barAndBox(page);
      return Math.round(bar.x + bar.width);
    })
    .toBe(1268);
});

test("Chinese selector switches copy immediately without changing the selected area", async ({
  page,
}) => {
  await page.setViewportSize({ width: 600, height: 500 });
  await openSelector(page, 1, true, "zh-CN");
  await expect(page.locator("html")).toHaveAttribute("lang", "zh-CN");
  await expect(page.locator(".hint-draw")).toContainText("拖动框选一行字幕");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "确认并开始" })).toBeFocused();
  const before = await page.locator("#selection-box").getAttribute("style");
  await page.evaluate(() => {
    window.selectorTest.failure = "The display changed. Select the subtitle area again.";
  });
  await page.keyboard.press("Enter");
  await expect(page.locator("#selector-error")).toHaveText("显示器已变更，请重新选择字幕区域。");
  await page.evaluate(() => window.selectorTest.emit("ui-language-changed", "en"));
  await expect(page.getByRole("button", { name: "Confirm and start" })).toBeFocused();
  await expect(page.locator("#selector-error")).toHaveText(
    "The display changed. Select the subtitle area again.",
  );
  await expect(page.locator("#selection-box")).toHaveAttribute("style", before);
});

test("a large selection can turn off stream visibility without changing the crop", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  const region = { x: 8, y: 8, width: 1264, height: 704 };
  await openSelector(page, 1.25, true, "en", region, true);
  const toggle = page.getByRole("switch", { name: "Show overlay in recordings and streams" });
  await expect(toggle).toBeChecked();
  await page.evaluate(() => {
    window.selectorTest.failure = "temporary write failure";
  });
  await toggle.click();
  await expect(page.getByText("Couldn’t change the setting.", { exact: false })).toBeVisible();
  await expect(toggle).toBeChecked();
  await page.evaluate(() => {
    window.selectorTest.failure = null;
  });
  await toggle.focus();
  await page.keyboard.press("Space");
  await expect(toggle).toBeHidden();
  await expect(page.getByRole("button", { name: "Confirm and start" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.selectorTest.calls.filter(
          ({ command }) => command === "save_settings" || command === "complete_area_selection",
        ),
      ),
    )
    .toEqual([
      {
        command: "save_settings",
        args: { overlayEdit: { kind: "screenCaptureVisibility", value: false } },
      },
      {
        command: "save_settings",
        args: { overlayEdit: { kind: "screenCaptureVisibility", value: false } },
      },
      {
        command: "complete_area_selection",
        args: {
          requestId: "request-17",
          selectionId: 17,
          region,
          scaleFactor: 1.25,
          startTranslation: true,
        },
      },
    ]);
});

test("normal selection does not show the stream visibility switch", async ({ page }) => {
  await openSelector(page, 1, true, "en", { x: 100, y: 180, width: 300, height: 75 }, true);
  await expect(page.getByRole("switch")).toBeHidden();
});

test("on several screens the hint to move the window stays up after drawing", async ({ page }) => {
  await openSelector(page, 1);
  const hint = page.locator("#screen-hint");
  await expect(hint).toBeHidden();
  await page.evaluate(() => {
    window.selectorTest.multipleDisplays = true;
    window.selectorTest.emit("selector-opened", null);
  });
  await expect(hint).toHaveText(
    "Video on another screen? Press Esc, move Meowcal Sub there, and select again.",
  );
  await expect(hint).toBeVisible();
  await page.mouse.move(200, 300);
  await page.mouse.down();
  await page.mouse.move(700, 360);
  await page.mouse.up();
  await expect(page.locator("body")).toHaveAttribute("data-phase", "adjust");
  await expect(hint).toBeVisible();
});

test("on several screens a remembered area still shows the hint to move the window", async ({
  page,
}) => {
  const region = { x: 100, y: 180, width: 300, height: 75 };
  await openSelector(page, 1, true, "en", region, false, true);
  await expect(page.locator("body")).toHaveAttribute("data-phase", "adjust");
  await expect(page.locator("#screen-hint")).toBeVisible();
});

async function startExit(page) {
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await page.evaluate(() => {
    window.selectorTest.closed = [];
    void window.selectorLeave(async () => {
      window.selectorTest.closed.push(
        getComputedStyle(document.querySelector(".instructions")).opacity,
      );
    });
  });
}

const closes = (page) => page.evaluate(() => window.selectorTest.closed);

for (const source of ["Windows", "app"]) {
  test(`selector exit with reduced motion from ${source} waits just one frame`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: source === "Windows" ? "reduce" : "no-preference" });
    await openSelector(page);
    if (source === "app") {
      await page.evaluate(() => {
        document.documentElement.dataset.reduceMotion = "true";
      });
    }
    await startExit(page);
    expect(await closes(page)).toEqual([]);
    await page.clock.runFor(17);
    expect(await closes(page)).toEqual(["0"]);
  });
}

test("selector exit waits for the last leaving bar and handles animation cancellation", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openSelector(page, 1, false, "en", null, false, true);
  await expect(page.locator("#screen-hint")).toBeVisible();
  await page.addStyleTag({
    content: ".selector-leaving :is(.instructions, .screen-hint) { animation-play-state: paused; }",
  });
  await startExit(page);
  await page.locator(".instructions").evaluate((bar) => bar.getAnimations()[0].finish());
  await page.clock.runFor(250);
  expect(await closes(page)).toEqual([]);
  await page.locator(".screen-hint").evaluate((bar) => bar.getAnimations()[0].cancel());
  await page.clock.runFor(32);
  expect(await closes(page)).toEqual(["0"]);
});

test("selector exit cannot hang on a stalled animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openSelector(page);
  await page.addStyleTag({
    content: ".selector-leaving .instructions { animation-play-state: paused; }",
  });
  await startExit(page);
  await page.clock.runFor(1500);
  expect(await closes(page)).toEqual(["0"]);
});

for (const [family, mode] of [
  ["sketch", "light"],
  ["minimal", "dark"],
]) {
  test.describe(`themed selector ${family}`, () => {
    test.use({ deviceScaleFactor: 1.5 });
    test("draw and adjust controls show one themed drawing", async ({ page }, info) => {
      await page.setViewportSize({ width: 1000, height: 700 });
      await openSelector(page, 1.5);
      await page.evaluate(
        ({ family, mode }) => window.selectorTest.emit("ui-appearance-changed", { family, mode }),
        { family, mode },
      );
      await expect(page.locator("body")).toHaveAttribute("data-family", family);
      await expect(page.locator(".hint-draw .glyph-" + family)).toHaveCSS("display", "inline");
      await page.screenshot({ path: info.outputPath("draw.png"), animations: "disabled" });
      await page.mouse.move(100, 300);
      await page.mouse.down();
      await page.mouse.move(700, 380);
      await page.mouse.up();
      const confirm = page.getByRole("button", { name: "Use this area" });
      await expect(confirm.locator(".glyph-" + family)).toHaveCSS("display", "inline");
      await expect(confirm.locator(".glyph-classic")).toHaveCSS("display", "none");
      await expect(confirm).toBeVisible();
      await confirm.focus();
      await page.screenshot({ path: info.outputPath("adjust.png"), animations: "disabled" });
      await page.emulateMedia({ forcedColors: "active" });
      await page.screenshot({ path: info.outputPath("high-contrast.png"), animations: "disabled" });
    });
  });
}
