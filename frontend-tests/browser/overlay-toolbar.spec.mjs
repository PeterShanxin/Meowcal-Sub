import { expect } from "@playwright/test";
import { clickThrough, moveCursor, openOverlay, test } from "./overlay-fixture.mjs";

test("exit is keyboard accessible, ignores repeat activation and resets for the next session", async ({
  page,
}) => {
  await openOverlay(page);
  const exit = page.getByRole("button", { name: "Exit translation", exact: true });
  await expect(exit).toBeVisible();
  await exit.focus();
  await page.keyboard.press("Enter");
  await expect(exit).toBeDisabled();
  await page.keyboard.press("Enter");
  expect(
    await page.evaluate(
      () => window.overlayTest.calls.filter((c) => c.command === "exit_translation").length,
    ),
  ).toBe(1);
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-visibility", false);
    window.overlayTest.pendingExit();
  });
  await expect(page.locator("#translation-island")).toBeHidden();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-visibility", true);
    window.overlayTest.start(2);
  });
  await page.locator(".capture-frame").hover({ position: { x: 20, y: 10 } });
  await expect(exit).toBeEnabled();
});

test("failed exit stays usable with an error and a working retry", async ({ page }) => {
  await openOverlay(page, { x: 0, y: 0, width: 50, height: 50 });
  const toolbar = page.getByRole("group", { name: "Translation controls" });
  const alert = page.getByRole("alert");
  await page.evaluate(() => (window.overlayTest.exitFailure = "Capture is still stopping."));
  const exit = page.getByRole("button", { name: "Exit translation", exact: true });
  await exit.click();
  await expect(alert).toContainText("Capture is still stopping.");
  await expect(toolbar).toBeInViewport({ ratio: 1 });
  await expect(alert).toBeInViewport({ ratio: 1 });
  await expect(exit).toBeEnabled();
  await expect(page.locator("#capture-frames")).not.toHaveClass(/dragging/);
  await page.evaluate(() => (window.overlayTest.exitFailure = null));
  await exit.click();
  await expect(alert).toBeHidden();
  await expect(exit).toBeDisabled();
});

test("native close requests use the same guarded exit action", async ({ page }) => {
  await openOverlay(page);
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-exit-requested");
    window.overlayTest.emit("overlay-exit-requested");
  });
  await expect(page.getByRole("button", { name: "Exit translation", exact: true })).toBeDisabled();
  expect(
    await page.evaluate(
      () => window.overlayTest.calls.filter((c) => c.command === "exit_translation").length,
    ),
  ).toBe(1);
});

for (const scale of [1, 1.25, 1.5, 2]) {
  test.describe(`Overlay at ${scale}x scale`, () => {
    test.use({ deviceScaleFactor: scale });
    test("style controls retain stable geometry, clear resize handles and take the pointer", async ({
      page,
    }) => {
      await openOverlay(page);
      const toolbar = page.locator("#translation-island");
      const style = page.getByRole("button", { name: "Subtitle style", exact: true });
      await style.click();
      // The panel takes the island's place, so the gear is out of view until it closes.
      await expect(page.getByRole("dialog", { name: "Subtitle style" })).toBeVisible();
      await expect(page.locator("#island-font-size")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
      await expect(style).toBeFocused();
      await toolbar.evaluate(async (element) => {
        await Promise.all(
          element.getAnimations({ subtree: true }).map((animation) => animation.finished),
        );
      });
      const geometry = await toolbar.evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const frame = document.querySelector(".capture-frame");
        return {
          x: Math.round(rect.x),
          y: Math.round(rect.y),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
          radius: Math.min(
            parseFloat(getComputedStyle(element).borderTopLeftRadius),
            rect.width / 2,
            rect.height / 2,
          ),
          transform: getComputedStyle(frame).transform,
          filter: getComputedStyle(frame).filter,
          buttons: [...element.querySelectorAll(".island-face:not([inert]) button:not([hidden])")]
            .filter((button) => !button.closest("[hidden]"))
            .map((button) => button.getBoundingClientRect().width),
        };
      });
      expect(geometry.transform).toBe("none");
      expect(geometry.filter).toBe("none");
      expect(geometry.buttons.length).toBeGreaterThanOrEqual(2);
      expect(geometry.buttons.every((width) => width >= 32)).toBe(true);
      expect(geometry.radius).toBe(Math.min(20, geometry.height / 2));
      await moveCursor(page, {
        x: geometry.x + geometry.width / 2,
        y: geometry.y + geometry.height / 2,
      });
      await expect.poll(() => clickThrough(page)).toBe(false);
      // The capture area inside the frame border belongs to the video once the
      // keyboard has left the controls.
      await style.blur();
      await moveCursor(page, { x: 275, y: 230 });
      await expect.poll(() => clickThrough(page)).toBe(true);
      await expect(toolbar).toBeInViewport();
      const box = await toolbar.boundingBox();
      for (const handle of await page.locator(".resize-handle").all()) {
        const handleBox = await handle.boundingBox();
        expect(
          box.x + box.width <= handleBox.x ||
            handleBox.x + handleBox.width <= box.x ||
            box.y + box.height <= handleBox.y ||
            handleBox.y + handleBox.height <= box.y,
        ).toBe(true);
      }
      await toolbar.screenshot({
        path: test.info().outputPath("overlay-toolbar.png"),
        omitBackground: true,
      });
    });
  });
}

test("only painted controls take the pointer, also while the style menu is open", async ({
  page,
}) => {
  await openOverlay(page);
  await page.evaluate(() =>
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 1,
      displayState: "translated",
      translated: "A subtitle",
      timestamp: Date.now(),
    }),
  );
  const plate = page.locator(".subtitle-container");
  await expect(plate).toBeVisible();
  const center = async (locator) => {
    const box = await locator.boundingBox();
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const expectAt = async (point, ignore) => {
    await moveCursor(page, point);
    await expect.poll(() => clickThrough(page)).toBe(ignore);
  };
  await expectAt(await center(plate), false);
  await expectAt({ x: 101, y: 200 }, false); // frame border
  await expectAt({ x: 275, y: 230 }, true); // capture area
  await expectAt({ x: 900, y: 600 }, true); // elsewhere on screen
  await page.getByRole("button", { name: "Subtitle style", exact: true }).click();
  const panel = page.locator("#island-style");
  await expect(panel).toBeVisible();
  await expectAt(await center(panel), false);
  // In a small viewport the panel can cover part of the capture area.
  const box = await panel.boundingBox();
  const uncovered = [
    { x: 110, y: 190 },
    { x: 440, y: 190 },
    { x: 110, y: 270 },
    { x: 440, y: 270 },
  ].find(({ x, y }) => x < box.x || x > box.x + box.width || y < box.y || y > box.y + box.height);
  await expectAt(uncovered, true);
  await expectAt({ x: 900, y: 600 }, true);
  await expect(panel).toBeVisible();
});

test("controls fit a small region at the screen edge and fade without leaving click targets", async ({
  page,
}) => {
  await page.clock.install();
  await openOverlay(page, { x: 0, y: 0, width: 50, height: 50 });
  await page.evaluate(() => window.overlayTest.line());
  await page.clock.runFor(2700);
  const toolbar = page.locator("#translation-island");
  await expect(toolbar).toBeInViewport();
  expect((await toolbar.boundingBox()).x).toBeGreaterThan(57);
  await page.evaluate(() => {
    window.overlayTest.cursor = { x: 2000, y: 2000 };
    document.activeElement?.blur();
  });
  await page.mouse.move(400, 300);
  await page.clock.runFor(4700);
  await expect(toolbar).toBeHidden();
  await page.evaluate(() => {
    window.overlayTest.cursor = { x: 20, y: 20 };
  });
  await page.clock.runFor(300);
  await expect(toolbar).toBeVisible();
});

test("wide top-edge capture keeps the toolbar entirely outside source pixels", async ({ page }) => {
  const width = page.viewportSize().width;
  await openOverlay(page, { x: 0, y: 0, width, height: 100 });
  const toolbar = page.locator("#translation-island");
  await expect(toolbar).toBeInViewport();
  expect((await toolbar.boundingBox()).y).toBeGreaterThan(100);
});

test("controls move back outside when the capture shrinks", async ({ page }) => {
  const { width, height } = page.viewportSize();
  await openOverlay(page, { x: 0, y: 0, width, height });
  await expect(page.locator("#translation-island")).toBeInViewport({ ratio: 1 });
  await page.evaluate(() =>
    window.overlayTest.setAreas([{ id: 1, x: 100, y: 180, width: 350, height: 100 }]),
  );
  await expect(page.locator("#translation-island")).toBeVisible();
  await expect(page.locator("#translation-island .island-face:not([inert])")).toBeVisible();
});

test("window activation reveals controls without a ring and Tab keeps them visible", async ({
  page,
}) => {
  await page.clock.install();
  await openOverlay(page);
  await page.evaluate(() => window.overlayTest.line());
  await page.clock.runFor(2700);
  await page.evaluate(() => {
    window.overlayTest.cursor = { x: 2000, y: 2000 };
  });
  await page.mouse.move(500, 400);
  await page.clock.runFor(4700);
  await expect(page.locator("#translation-island")).toBeHidden();
  const settings = page.getByRole("button", { name: "Subtitle style", exact: true });
  const exit = page.getByRole("button", { name: "Exit translation", exact: true });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(settings).toBeVisible();
  await expect(settings).toHaveCSS("outline-style", "none");
  await page.clock.runFor(4700);
  await expect(settings).toBeHidden();
  await page.keyboard.press("Tab");
  await expect(page.locator("#island-pair .language-source")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#island-pair .language-swap")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(page.locator("#island-pair .language-target")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Add a subtitle area", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(settings).toBeFocused();
  await expect(settings).toHaveCSS("outline-style", "solid");
  await page.keyboard.press("Tab");
  await expect(exit).toBeFocused();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(exit).toBeFocused();
  await page.clock.runFor(4700);
  await expect(page.locator("#translation-island")).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(exit).toBeDisabled();
});

test("waiting persists until source subtitles return and can appear again for a later gap", async ({
  page,
}) => {
  await page.clock.install();
  await openOverlay(page);
  await page.evaluate(() => window.overlayTest.line());
  await page.clock.runFor(2700);
  const status = page.locator("#translation-island .island-face:not([inert])");
  await page.evaluate(() =>
    window.overlayTest.emit("subtitle-activity", {
      sessionId: 1,
      captureId: 60,
      state: "waiting",
    }),
  );
  await expect(status).toContainText("Waiting for subtitles…");
  await expect(status).not.toHaveClass(/stacked/);
  await page.clock.runFor(20_000);
  await expect(status).toBeVisible();
  await page.evaluate(() => window.overlayTest.emit("capture-status", { isError: true }));
  await expect(status).toHaveClass(/stacked/);
  await page.evaluate(() =>
    window.overlayTest.emit("subtitle-activity", {
      sessionId: 1,
      captureId: 61,
      state: "waiting",
    }),
  );
  await expect(status).toContainText("Waiting for subtitles…");
  await expect(status).not.toHaveClass(/stacked/);
  await page.evaluate(() =>
    window.overlayTest.emit("subtitle-activity", {
      sessionId: 1,
      captureId: 62,
      state: "active",
    }),
  );
  await expect(status).toHaveAttribute("data-kind", "controls");
  await page.evaluate(() =>
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 63,
      displayState: "noSubtitleText",
      translated: "",
      timestamp: Date.now(),
    }),
  );
  await expect(status).toHaveAttribute("data-kind", "controls");
  await page.evaluate(() =>
    window.overlayTest.emit("subtitle-activity", {
      sessionId: 1,
      captureId: 123,
      state: "waiting",
    }),
  );
  await expect(status).toContainText("Waiting for subtitles…");
});

test("normal subtitle gaps and transient diagnostics leave the movie quiet", async ({ page }) => {
  await openOverlay(page);
  await page.evaluate(() =>
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 1,
      displayState: "translated",
      translated: "A readable subtitle",
      backendUsed: "local_engine",
      warnings: [],
      timestamp: Date.now(),
    }),
  );
  const subtitles = page.locator(".subtitle-container");
  await expect(subtitles).toBeVisible();
  await expect(page.locator("#translation-island")).not.toHaveAttribute(
    "data-state",
    /interrupted|engineStopped|failed|waiting/,
  );
  const before = await subtitles.boundingBox();
  for (const [captureId, displayState, warnings] of [
    [2, "sourceUnreadable", ["garbled"]],
    [3, "engineSlow", []],
    [4, "temporarilyUnavailable", ["local_engine: timeout"]],
    [5, "translated", ["local_engine: context_leakage", "local_engine: recovered_after_retry"]],
  ]) {
    await page.evaluate(
      ({ captureId, displayState, warnings }) =>
        window.overlayTest.emit("translation-update", {
          sessionId: 1,
          captureId,
          displayState,
          translated: "A readable subtitle",
          backendUsed: "local_engine",
          warnings,
          timestamp: Date.now(),
        }),
      { captureId, displayState, warnings },
    );
    await expect(page.locator(".subtitle-text")).toHaveText("A readable subtitle");
    await expect(page.locator("#translation-island")).not.toHaveAttribute(
      "data-state",
      /interrupted|engineStopped|failed|waiting/,
    );
    expect(await subtitles.boundingBox()).toEqual(before);
  }
  await page.evaluate(() => {
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 6,
      displayState: "noSubtitleText",
      translated: "",
      timestamp: Date.now(),
    });
    window.overlayTest.emit("subtitle-activity", { sessionId: 1, captureId: 7, state: "waiting" });
  });
  // A plate with no line steps away at once; the island says what is going on.
  await expect(subtitles).toHaveClass(/hidden/);
  await expect(page.locator(".plate-placeholder")).toBeHidden();
  await page.evaluate(() => {
    window.overlayTest.cursor = { x: 900, y: 600 };
    document.getElementById("capture-frames").classList.add("faded");
  });
  await expect(subtitles).toHaveCSS("opacity", "0");
  await expect(page.locator(".subtitle-text")).toHaveText("");
  await expect(page.locator("#translation-island .island-face:not([inert])")).toContainText(
    "Waiting for subtitles…",
  );
  await page.evaluate(() => {
    window.overlayTest.emit("subtitle-activity", { sessionId: 1, captureId: 8, state: "active" });
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 9,
      displayState: "translated",
      translated: "A readable subtitle",
      backendUsed: "local_engine",
      warnings: [],
      timestamp: Date.now(),
    });
  });
  await expect(page.locator(".subtitle-text")).toHaveText("A readable subtitle");
  await expect(subtitles).toBeVisible();
  await expect(page.locator("#translation-island")).not.toHaveAttribute(
    "data-state",
    /interrupted|engineStopped|failed|waiting/,
  );
});

test("preparation and actionable failures do not move subtitle geometry", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await openOverlay(page, undefined, "en", true, false);
  await page.evaluate(() => window.overlayTest.emit("overlay-preparing", { requestId: "one" }));
  const status = page.locator("#translation-island .island-face:not([inert])");
  await expect(status).toContainText("Loading the translation model…");
  await expect(status.getByRole("button", { name: "Cancel" })).toBeVisible();
  await page.evaluate(() => window.overlayTest.start(1, "one"));
  await page.evaluate(() =>
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 1,
      displayState: "translated",
      translated: "A readable subtitle",
      timestamp: Date.now(),
    }),
  );
  const subtitles = page.locator(".subtitle-container");
  await expect(subtitles).toBeVisible();
  const before = await subtitles.boundingBox();
  await page.evaluate(() =>
    window.overlayTest.emit("capture-status", {
      isError: true,
      message: "Screen capture failed: private endpoint details",
    }),
  );
  await expect(status).toContainText("Translation is interrupted.");
  await expect(status).not.toContainText("private");
  expect(await subtitles.boundingBox()).toEqual(before);
  const box = await status.boundingBox();
  await moveCursor(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await page.clock.runFor(500);
  expect(await clickThrough(page)).toBe(false);
  await page.evaluate(() =>
    window.overlayTest.emit("subtitle-activity", { sessionId: 1, captureId: 2, state: "active" }),
  );
  await expect(status).toHaveAttribute("data-kind", "started");
  await page.clock.runFor(400);
  await moveCursor(page, { x: 900, y: 600 });
  await page.clock.runFor(400);
  expect(await clickThrough(page)).toBe(true);
  await page.evaluate(() => {
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 3,
      displayState: "temporarilyUnavailable",
      warnings: ["local_engine: engine_recovery_failed"],
      timestamp: Date.now(),
    });
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 4,
      displayState: "noSubtitleText",
      timestamp: Date.now(),
    });
  });
  await expect(status).toContainText("Translation engine stopped.");
  const repair = status.getByRole("button", { name: "Exit and repair" });
  await repair.click();
  await expect(repair).toBeDisabled();
  expect(
    await page.evaluate(() =>
      window.overlayTest.calls
        .filter((call) => call.command === "exit_translation")
        .map((call) => call.args),
    ),
  ).toEqual([{ returnHome: true, openRepair: true }]);
});

test("successive cues replace text without a slide or a moving subtitle anchor", async ({
  page,
}) => {
  await page.setViewportSize({ width: 900, height: 650 });
  const region = { x: 120, y: 520, width: 400, height: 80 };
  await openOverlay(page, region);
  const sample = await page.evaluate(async () => {
    const emit = (text, id) =>
      window.overlayTest.emit("translation-update", {
        sessionId: 1,
        captureId: id,
        updateId: id,
        cueId: id,
        displayState: "translated",
        backendUsed: "local_engine",
        translated: text,
        timestamp: Date.now(),
        original: "Authored source",
      });
    const plate = document.querySelector(".subtitle-container");
    const anchor = () => {
      const rect = plate.getBoundingClientRect();
      return { bottom: rect.bottom, centerX: rect.x + rect.width / 2 };
    };
    emit("Wait here.", 1);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const before = anchor();
    emit("Please wait by the entrance until the last train arrives at the station.", 2);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const text = document.querySelector(".subtitle-text");
    return {
      before,
      after: anchor(),
      transform: getComputedStyle(text).transform,
      animation: getComputedStyle(text).animationName,
      opacity: getComputedStyle(text).opacity,
      bottom: plate.getBoundingClientRect().bottom,
    };
  });
  expect(sample.transform).toBe("none");
  expect(sample.animation).toBe("none");
  expect(sample.opacity).toBe("1");
  expect(sample.bottom).toBeLessThan(region.y);
  expect(sample.after.bottom).toBeCloseTo(sample.before.bottom, 1);
  expect(sample.after.centerX).toBeCloseTo(sample.before.centerX, 1);
});

test("Chinese overlay switches controls and interruption copy while preserving subtitles", async ({
  page,
}) => {
  await openOverlay(page, undefined, "zh-CN");
  await expect(page.getByRole("button", { name: "字幕样式", exact: true })).toBeVisible();
  await expect(page.locator("#translation-island .island-face:not([inert])")).toContainText(
    "正在等待字幕…",
  );
  await page.evaluate(() => {
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 1,
      updateId: 1,
      displayState: "translated",
      translated: "A subtitle stays in its selected translation language.",
      timestamp: Date.now(),
    });
    window.overlayTest.emit("capture-status", { isError: true });
  });
  await expect(page.locator("#translation-island .island-face:not([inert])")).toContainText(
    "翻译已中断。",
  );
  const before = await page.locator(".subtitle-container").boundingBox();
  await page.evaluate(() => window.overlayTest.emit("ui-language-changed", "en"));
  await expect(page.getByRole("button", { name: "Exit to Home" })).toBeVisible();
  await expect(page.locator("#translation-island .island-face:not([inert])")).toContainText(
    "Translation is interrupted.",
  );
  await expect(page.locator(".subtitle-text")).toHaveText(
    "A subtitle stays in its selected translation language.",
  );
  expect(await page.locator(".subtitle-container").boundingBox()).toEqual(before);
});

test("the capture outline gives direct resize and keeps a separate move band", async ({ page }) => {
  await openOverlay(page);
  const frame = page.locator(".capture-frame");
  const top = frame.locator('.resize-handle[data-position="n"]');
  // An off-center edge is actionable, not just the old centered handle.
  await moveCursor(page, { x: 203, y: 177 });
  await page.mouse.move(203, 177);
  await expect.poll(() => clickThrough(page)).toBe(false);
  await expect(top).toHaveCSS("cursor", "ns-resize");
  await expect(frame).toHaveCSS("border-top-color", "rgba(232, 238, 247, 0.87)");
  await expect(frame).toHaveCSS("border-left-color", "rgba(232, 238, 247, 0.52)");
  await page.mouse.down();
  await page.mouse.move(203, 149);
  expect((await frame.boundingBox()).y).toBe(152);
  expect((await frame.boundingBox()).height).toBe(128);
  await page.mouse.up();
  await expect.poll(async () => (await frame.boundingBox()).y).toBe(152);

  await moveCursor(page, { x: 104, y: 205 });
  await page.mouse.move(104, 205);
  await expect.poll(() => clickThrough(page)).toBe(false);
  await page.mouse.down();
  await page.mouse.move(124, 217);
  expect((await frame.boundingBox()).x).toBe(120);
  expect((await frame.boundingBox()).width).toBe(350);
  await page.mouse.up();

  await moveCursor(page, { x: 280, y: 220 });
  await expect.poll(() => clickThrough(page)).toBe(true);
  await moveCursor(page, { x: 850, y: 390 });
  await page.mouse.move(850, 390);
  await expect(page.locator("#capture-frames")).toHaveClass(/faded/, { timeout: 6500 });
});

test("morph hit testing follows the painted island and its rounded corners", async ({ page }) => {
  await openOverlay(page, undefined, "en", true, false);
  const island = page.locator("#translation-island");
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-preparing", { requestId: "one" });
    const size = document.querySelector("#translation-island").getAnimations()[0];
    size.pause();
    size.currentTime = 65;
  });
  const partial = await island.boundingBox();
  await moveCursor(page, { x: partial.x + partial.width / 2, y: partial.y + partial.height / 2 });
  await expect.poll(() => clickThrough(page)).toBe(false);
  await moveCursor(page, { x: partial.x - 2, y: partial.y + partial.height / 2 });
  await expect.poll(() => clickThrough(page)).toBe(true);
  await moveCursor(page, { x: partial.x + 1, y: partial.y + 1 });
  await expect.poll(() => clickThrough(page)).toBe(true);
  await island.evaluate((el) => el.getAnimations()[0].finish());
  const full = await island.boundingBox();
  expect(full.width).toBeGreaterThan(partial.width);
  expect(full.x + full.width).toBeCloseTo(partial.x + partial.width, 0);
  await moveCursor(page, { x: partial.x - 2, y: full.y + full.height / 2 });
  await expect.poll(() => clickThrough(page)).toBe(false);
});

test("reduced motion swaps immediately and measures elapsed time without rotating the orbit", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await openOverlay(page, undefined, "zh-CN", true, false);
  await page.evaluate(() => window.overlayTest.emit("overlay-preparing", { requestId: "one" }));
  const island = page.locator("#translation-island");
  await expect(island.locator(".island-time")).toBeHidden();
  await expect(island.locator(".island-orbit")).toHaveCSS("animation-name", "none");
  await page.clock.runFor(3050);
  await expect(island.locator(".island-time")).toHaveText("3 秒");
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-session-started", {
      requestId: "one",
      sessionId: 1,
      sourceLanguage: "de-DE",
      targetLanguage: "ja-JP",
    });
    window.overlayTest.line(1, 830);
  });
  await expect(island).toContainText("德语");
  await expect(island).toContainText("日语");
  expect(await island.evaluate((el) => el.getAnimations({ subtree: true }).length)).toBe(0);
  await page.clock.runFor(2400);
  await expect(island.locator(".island-time")).toHaveText("延迟 0.8 秒");
  await expect(island.locator(".island-time")).toHaveAttribute("aria-label", /耗时中位数/);
  await expect(island.locator(".island-backend")).toBeHidden();
});

test("the island names the hardware the latest line was translated on", async ({ page }) => {
  await page.clock.install();
  await openOverlay(page, undefined, "zh-CN");
  await page.evaluate(() => window.overlayTest.line(1, 640, "npu"));
  await page.clock.runFor(2400);
  const island = page.locator("#translation-island .island-face:not([inert])");
  await expect(island.locator(".island-backend")).toHaveText("NPU 加速");
  await expect(island.locator(".island-time")).toHaveText("延迟 0.6 秒");
  await expect(island.locator(".island-time")).toHaveAttribute("aria-label", /^NPU 加速, /);
  await page.evaluate(() => window.overlayTest.line(2, 900, "cpu"));
  await expect(island.locator(".island-backend")).toHaveText("CPU 运行");
});

test("the island tells the viewer when lines keep translating slowly", async ({ page }) => {
  await openOverlay(page, undefined, "zh-CN");
  const slowLine = (captureId) =>
    page.evaluate(
      (captureId) =>
        window.overlayTest.emit("translation-update", {
          sessionId: window.overlayTest.sessionId,
          captureId,
          displayState: "translated",
          translated: "A subtitle",
          timestamp: Date.now(),
          totalMs: 9000,
          acceleration: "cpu",
          slow: true,
        }),
      captureId,
    );
  const island = page.locator("#translation-island");
  const face = island.locator(".island-face:not([inert])");
  await slowLine(1);
  await expect(face).not.toHaveAttribute("data-kind", "slow");
  await slowLine(2);
  await expect(face).toHaveAttribute("data-kind", "slow");
  await expect(face).toContainText("翻译较慢，关掉其他程序会快一些。");
  await expect(face.locator(".island-alert")).toBeVisible();
  await expect(page.locator("#island-pair")).toBeVisible();
  await page.evaluate(() => {
    window.overlayTest.cursor = { x: 900, y: 600 };
    document.getElementById("capture-frames").classList.add("faded");
  });
  // A faded island still shows the notice, without the controls around it.
  await expect(face).toContainText("翻译较慢");
  await expect(page.locator("#island-pair")).toBeHidden();
  for (const captureId of [3, 4, 5, 6])
    await page.evaluate((id) => window.overlayTest.line(id, 900, "cpu"), captureId);
  await expect(island.getByText("翻译较慢").filter({ visible: true })).toHaveCount(0);
});

test("a narrow screen drops the latency, then gives the slow notice its own row", async ({
  page,
}) => {
  await openOverlay(page);
  await page.setViewportSize({ width: 1280, height: 430 });
  for (const captureId of [1, 2])
    await page.evaluate(
      (captureId) =>
        window.overlayTest.emit("translation-update", {
          sessionId: window.overlayTest.sessionId,
          captureId,
          displayState: "engineSlow",
          timestamp: Date.now(),
        }),
      captureId,
    );
  // The first lines timing out is enough; no line has to land first.
  const face = page.locator("#translation-island .island-face:not([inert])");
  await expect(face).toHaveAttribute("data-kind", "slow");
  await expect(face).toContainText("Translation is slow. Closing other apps helps.");
  await page.evaluate(() => window.overlayTest.line(3, 9200, "cpu"));
  await expect(face.locator(".island-time")).toHaveText("Latency 9.2 s");
  await expect(face).not.toHaveClass(/narrow|stack/);
  // Too narrow for one line without the latency.
  await page.setViewportSize({ width: 640, height: 430 });
  await expect(face).toHaveClass(/narrow/);
  await expect(face).not.toHaveClass(/stack/);
  await expect(face.locator(".island-meta")).toBeHidden();
  // Narrow enough that the English notice and the language pair cannot share one line.
  await page.setViewportSize({ width: 420, height: 430 });
  await expect(face).toHaveClass(/stack/);
  const faceBox = await face.boundingBox();
  const messageBox = await face.locator(".island-message").boundingBox();
  const viewport = page.viewportSize();
  expect(faceBox.x + faceBox.width).toBeLessThanOrEqual(viewport.width);
  const buttons = face.locator("button").filter({ visible: true });
  expect(await buttons.count()).toBeGreaterThan(0);
  for (const box of await Promise.all(
    (await buttons.all()).map((button) => button.boundingBox()),
  )) {
    expect(box.x + box.width).toBeLessThanOrEqual(faceBox.x + faceBox.width + 0.5);
    expect(box.y).toBeGreaterThanOrEqual(messageBox.y + messageBox.height - 0.5);
  }
});

test("the app's Reduce motion stops overlay motion while Windows animations stay on", async ({
  page,
}) => {
  await openOverlay(page, undefined, "en", true, false);
  await page.evaluate(() => window.overlayTest.emit("overlay-preparing", { requestId: "one" }));
  const orbit = page.locator("#translation-island .island-orbit");
  await expect(orbit).not.toHaveCSS("animation-name", "none");
  await page.evaluate(() =>
    window.overlayTest.emit("ui-appearance-changed", { theme: "midnight", reduceMotion: true }),
  );
  await expect(orbit).toHaveCSS("animation-name", "none");
  await expect(page.locator(".capture-frame")).toHaveCSS(
    "transition-duration",
    /^1e-05s|0\.00001s/,
  );
});

test("subtitle style stays reachable when the panel cannot sit beside a wide capture", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await openOverlay(page, { x: 0, y: 100, width: 1280, height: 520 });
  const style = page.getByRole("button", { name: "Subtitle style", exact: true });
  await style.click();
  const panel = page.getByRole("dialog", { name: "Subtitle style" });
  const island = page.locator("#translation-island");
  await expect(island).toBeVisible();
  if (await panel.isVisible()) {
    await expect(island).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
  }
  await expect(style).toBeVisible();
});

test("long startup errors keep the recovery action outside a full-width crop", async ({ page }) => {
  await openOverlay(
    page,
    { x: 0, y: 330, width: page.viewportSize().width, height: 100 },
    "en",
    true,
    false,
  );
  const details = "<unavailable> ".repeat(200);
  await page.evaluate((message) => {
    window.overlayTest.emit("overlay-preparing", { requestId: "failed" });
    window.overlayTest.emit("overlay-preparation-failed", { requestId: "failed", message });
  }, details);
  const island = page.locator("#translation-island");
  const alert = island.getByRole("alert");
  await expect(alert).toHaveText("Translation couldn’t start.");
  expect(await alert.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(false);
  await expect(island.getByRole("button", { name: "Try again" })).toBeInViewport({ ratio: 1 });
  const box = await island.boundingBox();
  expect(box.y + box.height).toBeLessThan(330);
});

test("a reloaded overlay restores the current session and displays updates without a session-started event", async ({
  page,
}) => {
  await openOverlay(page);
  await page.evaluate(() => {
    const snapshot = {
      event: "overlay-session-started",
      payload: {
        sessionId: 9,
        requestId: "started-before-reload",
        sourceLanguage: "ja-JP",
        targetLanguage: "zh-CN",
      },
      areas: window.overlayTest.snapshot,
    };
    sessionStorage.setItem(
      "overlayReplay",
      JSON.stringify({
        snapshot,
        earlyLine: {
          sessionId: 9,
          captureId: 7,
          areaId: 1,
          displayState: "translated",
          translated: "First after reload",
          totalMs: 420,
          timestamp: Date.now(),
        },
      }),
    );
  });
  await page.reload();
  await expect(page.locator(".subtitle-text")).toHaveText("First after reload");
  await expect(page.locator(".subtitle-container")).toHaveClass(/visible/);
  await expect(page.locator("#translation-island")).toContainText("Japanese");
  await page.evaluate(() => {
    const send = (sessionId, translated) =>
      window.overlayTest.emit("translation-update", {
        sessionId,
        captureId: 8,
        areaId: 1,
        displayState: "translated",
        translated,
        totalMs: 280,
        timestamp: Date.now(),
      });
    send(9, "Second after reload");
    send(1, "Retired subtitle");
  });
  await expect(page.locator(".subtitle-text")).toHaveText("Second after reload");
});

test("the full-screen frame fades while the island waits for the first subtitle", async ({
  page,
}) => {
  await page.clock.install();
  await page.setViewportSize({ width: 960, height: 540 });
  await openOverlay(page, { x: 0, y: 0, width: 960, height: 540 }, "en", true, false);
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-preparing", { requestId: "full" });
    window.overlayTest.cursor = { x: -200, y: -200 };
    document.getElementById("capture-frames").dispatchEvent(new MouseEvent("mouseleave"));
  });
  await page.clock.runFor(4300);
  const frames = page.locator("#capture-frames");
  await expect(frames).not.toHaveClass(/faded/);
  await page.evaluate(() => window.overlayTest.start(1, "full"));
  await page.clock.runFor(4300);
  await expect(frames).toHaveClass(/faded/);
  await expect(page.locator("#translation-island")).toHaveAttribute("data-state", "waiting");
  await expect(page.locator("#exit-translation-button")).toBeInViewport({ ratio: 1 });
  await page.evaluate(() => window.overlayTest.line());
  await page.clock.runFor(500);
  await expect(page.locator("#translation-island")).toBeHidden();
});

test("a full-screen area keeps the startup failure and its exit action visible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 960, height: 540 });
  await openOverlay(page, { x: 0, y: 0, width: 960, height: 540 }, "en", true, false);
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-preparing", { requestId: "full" });
    window.overlayTest.emit("overlay-preparation-failed", {
      requestId: "full",
      message: "Model unavailable",
    });
  });
  await expect(page.locator("#island-home")).toBeInViewport({ ratio: 1 });
  await page.locator("#island-home").click();
  await expect(page.locator("#island-home")).toBeDisabled();
});

for (const failed of [false, true]) {
  test(
    "reload restores a " +
      (failed ? "dismissible failure" : "cancellable warmup with elapsed time"),
    async ({ page }) => {
      await openOverlay(page);
      await page.evaluate((failed) => {
        sessionStorage.setItem(
          "overlayReplay",
          JSON.stringify({
            snapshot: {
              areas: window.overlayTest.snapshot,
              event: failed ? "overlay-preparation-failed" : "overlay-preparing",
              payload: { requestId: "restored", elapsedMs: 7500, message: "Model unavailable" },
            },
          }),
        );
      }, failed);
      await page.reload();
      const island = page.locator("#translation-island");
      if (failed) {
        await expect(island.getByRole("alert")).toContainText("Translation couldn’t start.");
        await expect(island.getByRole("button", { name: "Try again" })).toBeEnabled();
      } else {
        await expect(island.getByRole("timer")).toHaveText(/^[78] s$/);
        await island.getByRole("button", { name: "Cancel" }).click();
        expect(
          await page.evaluate(() =>
            window.overlayTest.calls.filter((c) => c.command === "cancel_translation_preparation"),
          ),
        ).toEqual([{ command: "cancel_translation_preparation", args: { requestId: "restored" } }]);
      }
    },
  );
}

test("recovery without a subtitle announces once and gives way to repair", async ({ page }) => {
  await page.clock.install();
  await openOverlay(page);
  await page.clock.fastForward(3000);
  const island = page.locator("#translation-island");
  const message = island
    .getByRole("status")
    .filter({ hasText: "Translation engine is recovering…" });
  await page.evaluate(() => {
    const status = document.querySelector(".island-message");
    window.announcements = [];
    new MutationObserver(() => window.announcements.push(status.textContent)).observe(status, {
      childList: true,
    });
    window.overlayTest.emit("engine-recovery", { sessionId: 1, state: "engine_recovering" });
  });
  await page.clock.runFor(1100);
  await expect(message).toBeVisible();
  await page.evaluate(() => {
    window.overlayTest.emit("engine-recovery", { sessionId: 1, state: "engine_recovering" });
    window.overlayTest.emit("subtitle-activity", { sessionId: 1, captureId: 1, state: "waiting" });
  });
  await page.clock.runFor(1100);
  expect(await page.evaluate(() => window.announcements)).toEqual([
    "Translation engine is recovering…",
  ]);
  await page.evaluate(() =>
    window.overlayTest.emit("engine-recovery", { sessionId: 1, state: "engine_recovery_failed" }),
  );
  await expect(message).toHaveCount(0);
  await expect(island.getByRole("alert")).toHaveText("Translation engine stopped.");
  await expect(island.getByRole("button", { name: "Exit and repair" })).toBeVisible();
});

for (const [recovery, expected] of [
  ["engine_recovering", "recovering"],
  ["engine_recovery_failed", "engineStopped"],
  [undefined, "waiting"],
]) {
  test(`reload restores the current engine status (${expected}) without a cue`, async ({
    page,
  }) => {
    await page.clock.install();
    await openOverlay(page);
    await page.evaluate((recovery) => {
      sessionStorage.setItem(
        "overlayReplay",
        JSON.stringify({
          snapshot: {
            event: "overlay-session-started",
            payload: {
              sessionId: 9,
              sourceLanguage: "ja-JP",
              targetLanguage: "zh-CN",
              ocrEngine: "ppOcrV6",
              recovery,
            },
            areas: window.overlayTest.snapshot,
          },
        }),
      );
    }, recovery);
    // The first look below comes half a second before the notice, so nothing here may wait longer.
    await page.reload({ waitUntil: "domcontentloaded" });
    const island = page.locator("#translation-island");
    await page.waitForFunction(() => !document.querySelector("#translation-island").hidden);
    await page.evaluate(() => {
      window.overlayTest.emit("engine-recovery", { sessionId: 8, state: "engine_recovery_failed" });
      window.overlayTest.emit("engine-recovery", { sessionId: 8, state: "ready" });
    });
    if (expected === "recovering") {
      await page.clock.runFor(500);
      expect(await island.getAttribute("data-state")).toBe("started");
    }
    await page.clock.runFor(2600);
    expect(await island.getAttribute("data-state")).toBe(expected);
  });
}

test("screen change explains the stop over the film", async ({ page }) => {
  await openOverlay(page, undefined, "zh-CN");
  await page.evaluate(() => window.overlayTest.line());
  await expect(page.locator(".subtitle-text").filter({ hasText: "A subtitle" })).toBeVisible();
  await loseDisplay(page);
  await expect(page.getByText("屏幕已变化，翻译已停止。")).toBeVisible();
  await page.evaluate(() => window.overlayTest.line(2));
  await expect(page.locator(".subtitle-text").filter({ hasText: "A subtitle" })).toBeHidden();
  const select = page.getByRole("button", { name: "选择区域" });
  await expect(select).toBeEnabled();
  await expect(select).not.toBeFocused();
  await page.evaluate(() => {
    window.hideNotice = () => new Promise((resolve) => (window.finishHide = resolve));
  });
  await select.focus();
  await page.keyboard.press("Enter");
  await expect(select).toBeHidden();
  expect(
    await page.evaluate(() => window.overlayTest.events.some((e) => e.name === "display-reselect")),
  ).toBe(false);
  await page.evaluate(() => window.finishHide());
  await expect
    .poll(() =>
      page.evaluate(
        () => window.overlayTest.events.filter((e) => e.name === "display-reselect").length,
      ),
    )
    .toBe(1);
});

async function loseDisplay(page) {
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-visibility", false);
    window.overlayTest.emit(
      "display-invalidated",
      "The display changed. Select the subtitle area again.",
    );
  });
}

test("the notice retries a missing display and uses the new screen origin and scale", async ({
  page,
}) => {
  await openOverlay(page);
  await page.evaluate(() => {
    let attempts = 0;
    window.noticeMonitor = () =>
      ++attempts === 1
        ? null
        : {
            deviceId: "remaining",
            bounds: { x: -1920, y: 90, width: 1920, height: 1080 },
            scaleFactor: 1.5,
          };
  });
  await loseDisplay(page);
  const select = page.getByRole("button", { name: "Select area", exact: true });
  await expect(select).toBeEnabled();
  const box = await select.boundingBox();
  await page.evaluate(({ x, y }) => {
    window.overlayTest.cursor = { x: -1920 + (x + 8) * 1.5, y: 90 + (y + 8) * 1.5 };
  }, box);
  await expect.poll(() => clickThrough(page)).toBe(false);
  await moveCursor(page, { x: 0, y: 0 });
  await expect.poll(() => clickThrough(page)).toBe(true);
  await select.click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.overlayTest.events.find((e) => e.name === "display-reselect")?.payload.deviceId,
      ),
    )
    .toBe("remaining");
});

test("a new session cancels the notice and its delayed hide", async ({ page }) => {
  await page.clock.install();
  await openOverlay(page);
  await loseDisplay(page);
  await expect(page.getByRole("button", { name: "Select area", exact: true })).toBeEnabled();
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-visibility", true);
    window.overlayTest.start(2);
  });
  await expect(page.locator("#display-notice")).toBeHidden();
  await page.clock.fastForward(11000);
  await page.evaluate(() => window.overlayTest.line());
  await expect(page.locator(".subtitle-text")).toHaveText("A subtitle");
  expect(
    await page.evaluate(() =>
      window.overlayTest.calls.filter((c) => c.command === "set_display_notice" && !c.args.visible),
    ),
  ).toEqual([]);
});

test("a new session cancels a pending display reselection", async ({ page }) => {
  await openOverlay(page);
  await loseDisplay(page);
  await page.evaluate(() => {
    window.hideNotice = () => new Promise((resolve) => (window.finishHide = resolve));
  });
  await page.locator("#display-notice button").first().click();
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-visibility", true);
    window.overlayTest.start(2);
    window.finishHide();
  });
  expect(
    await page.evaluate(() => window.overlayTest.events.some((e) => e.name === "display-reselect")),
  ).toBe(false);
});

test("an Exit already in progress suppresses the display notice", async ({ page }) => {
  await openOverlay(page);
  await page.getByRole("button", { name: "Exit translation", exact: true }).click();
  await loseDisplay(page);
  await page.evaluate(() => window.overlayTest.pendingExit());
  await expect(page.locator("#display-notice")).toBeHidden();
  expect(
    await page.evaluate(() =>
      window.overlayTest.calls.some((c) => c.command === "set_display_notice"),
    ),
  ).toBe(false);
});

for (const action of ["timeout", "Escape", "Dismiss"]) {
  test(`screen change notice closes on ${action} without restarting`, async ({ page }) => {
    await page.clock.install();
    await openOverlay(page);
    await page.evaluate(() =>
      window.overlayTest.emit("ui-appearance-changed", { theme: "porcelain", reduceMotion: true }),
    );
    await loseDisplay(page);
    const notice = page.locator("#display-notice");
    await expect(notice).toHaveAttribute("data-theme", "porcelain");
    await expect(notice).toContainText("Translation stopped because the screen changed.");
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(notice.getByRole("button", { name: "Select area" })).toBeEnabled();
    if (action === "timeout") await page.clock.fastForward(11000);
    else if (action === "Escape") {
      // The player must not receive the release of the key: it would leave full screen.
      await page.keyboard.down("Escape");
      await expect(notice).toBeVisible();
      await page.keyboard.up("Escape");
    } else await page.getByRole("button", { name: "Dismiss", exact: true }).click();
    await expect(notice).toBeHidden();
    expect(
      await page.evaluate(() =>
        window.overlayTest.calls
          .filter((c) => c.command === "set_display_notice")
          .map((c) => c.args.visible),
      ),
    ).toEqual([true, false]);
    expect(
      await page.evaluate(() =>
        window.overlayTest.events.some((e) => e.name === "display-reselect"),
      ),
    ).toBe(false);
  });
}

for (const [family, mode] of [
  ["sketch", "light"],
  ["minimal", "dark"],
]) {
  test.describe(`themed overlay ${family}`, () => {
    test.use({ deviceScaleFactor: 1.5 });
    test("floating controls and disabled exit use the chosen icon family", async ({
      page,
    }, info) => {
      await openOverlay(page);
      await page.evaluate(
        ({ family, mode }) => {
          window.overlayTest.emit("ui-appearance-changed", { family, mode });
          window.overlayTest.line();
        },
        { family, mode },
      );
      await expect(page.locator("body")).toHaveAttribute("data-icon-family", family);
      const exit = page.getByRole("button", { name: "Exit translation", exact: true });
      await expect(exit.locator(".glyph-" + family)).toHaveCSS("display", "inline");
      await expect(exit.locator(".glyph-classic")).toHaveCSS("display", "none");
      await expect(page.locator(".plate-reset .glyph-" + family).first()).toHaveCSS(
        "display",
        "inline",
      );
      await expect(page.locator(".frame-remove .glyph-" + family).first()).toHaveCSS(
        "display",
        "inline",
      );
      await exit.focus();
      await page.screenshot({
        path: info.outputPath("floating-controls.png"),
        animations: "disabled",
      });
      await exit.click();
      await expect(exit).toBeDisabled();
      await page.screenshot({ path: info.outputPath("disabled-exit.png"), animations: "disabled" });
      await page.emulateMedia({ forcedColors: "active" });
      await page.screenshot({ path: info.outputPath("high-contrast.png"), animations: "disabled" });
      await page.evaluate(() => window.overlayTest.pendingExit());
    });
  });
}
