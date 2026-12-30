import { expect } from "@playwright/test";
import { clickThrough, moveCursor, openOverlay, test } from "./overlay-fixture.mjs";

async function controls(page, locale = "en") {
  await page.clock.install();
  await openOverlay(page, { x: 220, y: 400, width: 490, height: 90 }, locale);
  await page.evaluate(() => window.overlayTest.line(1, 1500));
  await expect(page.locator("#island-pair .language-source")).toBeVisible();
  await page.clock.runFor(3100);
  return page.locator("#island-pair");
}

test("language controls work immediately after the native session starts, before any line", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await openOverlay(page, undefined, "en", true, false);
  await page.evaluate(() => window.overlayTest.start(1));
  const island = page.locator("#translation-island");
  await expect(island).toHaveAttribute("data-state", "started");
  await island.locator(".language-source").click();
  await page.getByRole("listbox").getByRole("option", { name: "English", exact: true }).click();
  await expect(island.locator(".language-source")).toContainText("English");
  expect(
    await page.evaluate(() =>
      window.overlayTest.calls
        .filter((call) => call.command === "change_translation_languages")
        .map((call) => call.args),
    ),
  ).toEqual([{ sessionId: 1, sourceLanguage: "en-US", targetLanguage: "zh-CN" }]);
  await expect(island.locator(".island-time")).toBeEmpty();
});

test("a language name width morphs instead of snapping, unless reduced motion is enabled", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const pair = await controls(page);
  const target = pair.locator('meowcal-language-picker[side="target"]');
  await target.locator("button").click();
  await page.getByRole("listbox").getByRole("option", { name: "German", exact: true }).click();
  await expect(target).toHaveAttribute("data-language-width-morph", "");
  await page.clock.runFor(1200);
  await expect(target).not.toHaveAttribute("data-language-width-morph", "");
  await expect(target.locator(".language-name")).toHaveText("German");
  const shortWidth = (await target.boundingBox()).width;
  await target.locator("button").click();
  await page
    .getByRole("listbox")
    .getByRole("option", { name: "Simplified Chinese", exact: true })
    .click();
  const widths = [];
  for (let i = 0; i < 12; i++) {
    await page.clock.runFor(20);
    widths.push((await target.boundingBox()).width);
  }
  await page.clock.runFor(300);
  const longWidth = (await target.boundingBox()).width;
  expect(longWidth).toBeGreaterThan(shortWidth);
  for (const width of widths) {
    expect(width).toBeGreaterThanOrEqual(shortWidth - 1);
    expect(width).toBeLessThanOrEqual(longWidth + 1);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await target.locator("button").click();
  await page.getByRole("listbox").getByRole("option", { name: "German", exact: true }).click();
  await expect(target).not.toHaveAttribute("data-language-width-morph", "");
});

test("the picker lists a language without its reader and offers no install", async ({ page }) => {
  await openOverlay(page, undefined, "en", true, false);
  await page.evaluate(() => window.overlayTest.start(1));
  await page.getByRole("button", { name: /^From / }).click();
  await expect(page.getByRole("listbox").getByRole("option", { name: "Korean" })).toBeEnabled();
  await page.keyboard.press("Escape");
  // Readers are installed in Settings; the island only picks languages.
  await expect(page.locator("#island-pair select")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Install", exact: true })).toHaveCount(0);
});

test("both sides apply immediately, swap on collision, and reset the plate and median", async ({
  page,
}) => {
  const pair = await controls(page);
  await expect(pair).toHaveAccessibleName("Japanese to Simplified Chinese");
  const from = page.getByRole("button", { name: /^From / });
  const to = page.getByRole("button", { name: /^To / });
  await from.click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(22);
  await expect(
    page.getByRole("listbox").getByRole("option", { name: "Japanese", selected: true }),
  ).toBeVisible();
  await page.getByRole("listbox").getByRole("option", { name: "Simplified Chinese" }).click();
  await expect(to).toContainText("Japanese");
  await expect(page.locator(".subtitle-text")).toBeEmpty();
  await to.click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(36);
  await page.getByRole("listbox").getByRole("option", { name: "German" }).click();
  // The flash ends with its own animation, so it is watched for, not caught in time.
  await pair.evaluate((element) => {
    new MutationObserver(() => {
      window.flashed ||= element.classList.contains("flash");
    }).observe(element, { attributes: true });
  });
  await page.getByRole("button", { name: "Swap" }).click();
  await expect(from).toContainText("German");
  await page.evaluate(() => {
    window.overlayTest.emit("translation-update", {
      sessionId: 1,
      captureId: 50,
      displayState: "translated",
      translated: "Retired line",
      totalMs: 5000,
    });
    window.overlayTest.line(1, 300);
  });
  await expect(pair).toHaveAccessibleName("German to Simplified Chinese");
  await expect(pair.locator("button:focus")).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.flashed)).toBe(true);
  await expect(page.locator(".island-face:not([inert]) .island-time")).toHaveText("Latency 0.3 s");
  await page.clock.runFor(1200);
  await expect(pair).not.toHaveClass(/flash/);
});

test("changes the language pair from the top island before finding subtitles", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const pair = await controls(page);
  await page.evaluate(() => {
    window.overlayTest.publish((next) => {
      next.areas = [];
      next.autoFind = true;
    });
  });
  await expect(page.locator(".island-message")).toHaveText("Finding subtitles…");
  await expect(pair).toHaveAccessibleName("Japanese to Simplified Chinese");
  await page.clock.runFor(31_000);
  await expect(pair).toBeVisible();
  await page.getByRole("button", { name: /^From / }).click();
  await expect(page.getByRole("button", { name: /^To / })).toBeVisible();
  await expect(page.locator(".island-message")).toHaveText("Finding subtitles…");
  await expect(page.getByRole("listbox")).toBeVisible();
  await page.clock.runFor(260);
  const popup = await page.locator(".language-panel:popover-open").boundingBox();
  expect(popup).not.toBeNull();
  expect(
    await page.evaluate(
      (rect) =>
        window.overlayTest.calls
          .filter((call) => call.command === "set_overlay_surfaces")
          .at(-1)
          ?.args.surfaces.some(
            (area) =>
              area.x <= rect.x &&
              area.y <= rect.y &&
              area.x + area.width >= rect.x + rect.width &&
              area.y + area.height >= rect.y + rect.height,
          ),
      popup,
    ),
  ).toBe(true);
  await page.getByRole("listbox").getByRole("option", { name: "English" }).click();
  await page.getByRole("button", { name: /^To / }).click();
  await page.getByRole("listbox").getByRole("option", { name: "German" }).click();
  await expect(pair).toHaveAccessibleName("English to German");
  await expect(page.locator(".island-message")).toHaveText("Finding subtitles…");
  expect(
    await page.evaluate(() =>
      window.overlayTest.calls
        .filter((call) => call.command === "change_translation_languages")
        .map((call) => call.args),
    ),
  ).toEqual([
    { sessionId: 1, sourceLanguage: "en-US", targetLanguage: "zh-CN" },
    { sessionId: 2, sourceLanguage: "en-US", targetLanguage: "de-DE" },
  ]);
  await page.evaluate(() =>
    window.overlayTest.publish((next) => {
      next.autoFind = false;
    }),
  );
  await expect(page.locator(".island-message")).toHaveText("No subtitle area yet");
  await expect(pair).toBeVisible();
  await page.evaluate(() =>
    window.overlayTest.publish((next) => {
      next.autoFind = true;
      next.areas = [{ id: 1, x: 220, y: 400, width: 490, height: 90, origin: "found", plate: 1 }];
    }),
  );
  await expect(pair).toHaveAccessibleName("English to German");
});

test("an open dropdown follows the island when automatic finding locates an area", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const pair = await controls(page);
  await page.evaluate(() =>
    window.overlayTest.publish((next) => {
      next.areas = [];
      next.autoFind = true;
    }),
  );
  await pair.locator(".language-source").click();
  const panel = page.locator(".language-panel:popover-open");
  await expect(panel).toBeVisible();
  const start = await panel.boundingBox();
  await page.evaluate(() =>
    window.overlayTest.publish((next) => {
      next.areas = [{ id: 1, x: 100, y: 200, width: 320, height: 65, origin: "found", plate: 1 }];
    }),
  );
  await page.clock.runFor(500);
  await expect(panel).toBeVisible();
  const after = await panel.boundingBox();
  expect(after.y).not.toBe(start.y);
  await page.evaluate(() => window.overlayTest.emit("overlay-focus-lost"));
  await expect(panel).toBeHidden();
});

test("clicks on overlay surfaces and real document focus loss dismiss the picker", async ({
  page,
}) => {
  const pair = await controls(page);
  const from = pair.locator(".language-source");
  await from.click();
  await page.locator(".subtitle-container").click();
  await expect(pair).toBeVisible();
  await expect(page.getByRole("listbox")).toBeHidden();
  await from.click();
  await moveCursor(page, { x: 20, y: 20 });
  await page.clock.runFor(250);
  expect(await clickThrough(page)).toBe(true);
  // Input in a child browsing context produces a trusted blur without a
  // pointerdown on the overlay document, as with native focus leaving the window.
  await page.evaluate(() => {
    const other = document.createElement("iframe");
    other.style.cssText = "position:fixed;inset:0;width:60px;height:40px;pointer-events:auto";
    other.srcdoc = "<button>Film</button>";
    document.body.append(other);
    window.addEventListener("blur", (e) => (window.trustedBlur = e.isTrusted), { once: true });
  });
  await page.frameLocator("iframe").getByRole("button").click();
  await expect(pair).toBeVisible();
  expect(await page.evaluate(() => window.trustedBlur)).toBe(true);
  await expect(page.locator("iframe")).toBeFocused();
  await expect(pair).not.toHaveClass(/flash/);
});

test("a dismissed dropdown leaves the waiting status visible as the frame fades", async ({
  page,
}) => {
  const pair = await controls(page);
  await pair.locator(".language-source").click();
  await page.evaluate(() =>
    window.overlayTest.emit("subtitle-activity", { sessionId: 1, captureId: 8, state: "waiting" }),
  );
  await moveCursor(page, { x: 0, y: 0 });
  await page.mouse.move(0, 0);
  await page.keyboard.press("Escape");
  await pair.locator(".language-source").blur();
  await page.clock.runFor(4900);
  await expect(page.locator("#capture-frames")).toHaveClass(/faded/);
  await expect(page.locator("#translation-island")).toHaveAttribute("data-state", "waiting");
  await moveCursor(page, { x: 220, y: 400 });
  await page.clock.runFor(700);
  await expect(pair).toBeVisible();
  await expect(page.getByRole("listbox")).toBeHidden();
  await expect(page.locator("#translation-island")).toHaveAttribute("data-state", "waiting");
});

test("Chinese picker reports a failed change and honors reduced motion on close", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const pair = await controls(page, "zh-CN");
  const line = await page.locator(".subtitle-text").textContent();
  expect(line).toBeTruthy();
  await expect(pair.locator(".language-source")).toBeVisible();
  await page.evaluate(
    () =>
      (window.nativeLanguageChange = async () => {
        throw { code: "OCR_UNAVAILABLE", detail: "Fixture OCR unavailable" };
      }),
  );
  await page.getByRole("button", { name: "互换" }).click();
  await expect(page.getByRole("alert")).toContainText("无法启动该源语言的文字识别");
  await expect(page.locator(".subtitle-text")).toHaveText(line);
  await expect(page.getByRole("button", { name: /源语言.*日语/ })).toBeVisible();
  await page.evaluate(() => delete window.nativeLanguageChange);
  await page.getByRole("button", { name: "互换" }).click();
  await expect(pair).toContainText("简体中文");
  await expect(pair).not.toHaveClass(/flash/);
});

test("rapid picks keep the final intent while a previous change is pending", async ({ page }) => {
  const pair = await controls(page);
  await page.evaluate(() => {
    window.nativeLanguageChange = () =>
      new Promise((resolve) => {
        window.finishPick = resolve;
        delete window.nativeLanguageChange;
      });
  });
  const to = page.getByRole("button", { name: /^To / });
  for (const name of ["French", "Spanish", "Japanese"]) {
    await to.click();
    await page.getByRole("listbox").getByRole("option", { name, exact: true }).click();
  }
  const calls = () =>
    page.evaluate(() =>
      window.overlayTest.calls
        .filter((call) => call.command === "change_translation_languages")
        .map((call) => call.args),
    );
  expect(await calls()).toEqual([
    { sessionId: 1, sourceLanguage: "ja-JP", targetLanguage: "fr-FR" },
  ]);
  await page.evaluate(() => {
    window.overlayTest.line(9);
    window.finishPick();
  });
  await expect.poll(calls).toEqual([
    { sessionId: 1, sourceLanguage: "ja-JP", targetLanguage: "fr-FR" },
    { sessionId: 2, sourceLanguage: "es-ES", targetLanguage: "ja-JP" },
  ]);
  await expect(page.locator(".subtitle-text")).toBeEmpty();
  await page.evaluate(() => window.overlayTest.emit("overlay-focus-lost"));
  await expect(pair).toHaveAccessibleName("Spanish to Japanese");
});

test("arrow navigation crosses the opposite language without applying a pick", async ({ page }) => {
  await controls(page);
  const from = page.getByRole("button", { name: /^From / });
  await from.click();
  const search = page.getByRole("combobox", { name: "Search source languages" });
  const calls = () =>
    page.evaluate(
      () =>
        window.overlayTest.calls.filter((call) => call.command === "change_translation_languages")
          .length,
    );
  await search.press("ArrowUp");
  await search.press("ArrowUp");
  await expect(
    page.locator(`[id="${await search.getAttribute("aria-activedescendant")}"]`),
  ).toHaveText("Simplified Chinese");
  expect(await calls()).toBe(0);
  await expect(
    page.getByRole("listbox").getByRole("option", { name: "Japanese", selected: true }),
  ).toBeVisible();
  await search.press("Enter");
  await expect(from).toContainText("Simplified Chinese");
  await from.click();
  const lastSource = await page.getByRole("listbox").getByRole("option").last().innerText();
  await search.press("ArrowUp");
  await search.press("Enter");
  await expect(from).toContainText(lastSource.trim());
  expect(await calls()).toBe(2);
});

test("the waiting face offers the pair before its status and reopens before any line", async ({
  page,
}) => {
  await page.clock.install();
  await openOverlay(page, { x: 220, y: 400, width: 490, height: 90 });
  await page.evaluate(() => window.overlayTest.start(2, undefined, "windows"));
  await page.clock.runFor(3100);
  const pair = page.locator("#island-pair");
  const waiting = page.getByRole("status").filter({ hasText: "Waiting for subtitles" });
  await expect(waiting).toBeVisible();
  await expect(pair).toBeVisible();
  const gap = await pair.evaluate((button) => {
    const status = button.closest(".island-row").querySelector(".island-message");
    return status.getBoundingClientRect().left - button.getBoundingClientRect().right;
  });
  expect(gap).toBeGreaterThanOrEqual(0);
  // This session uses Windows OCR. German still appears in the source list.
  await page.getByRole("button", { name: /^From / }).click();
  await expect(page.getByRole("listbox").getByRole("option", { name: "German" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(waiting).toBeVisible();
  await expect(pair.locator(".language-source")).toBeFocused();
  await page.getByRole("button", { name: /^To / }).click();
  await page.getByRole("listbox").getByRole("option", { name: "German" }).click();
  await page.getByRole("button", { name: /^To / }).click();
  await expect(page.getByRole("listbox").getByRole("option", { name: "Japanese" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Swap" }).click();
  await expect(pair).toHaveAccessibleName("German to Japanese");
  await expect(waiting).toBeVisible();
  await page.evaluate(() => window.overlayTest.line(1, 600));
  await expect(page.locator("#translation-island")).toHaveAttribute("data-state", "controls");
});

test("the search list stays inside a small island window and accepts the pointer outside the island face", async ({
  page,
}) => {
  await page.setViewportSize({ width: 560, height: 430 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openOverlay(page, { x: 96, y: 285, width: 320, height: 65 });
  await page.getByRole("button", { name: /^From / }).click();
  const list = page.getByRole("listbox");
  const bounds = await list.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(560);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(430);
  const point = { x: bounds.x + 16, y: bounds.y + bounds.height - 6 };
  const face = await page.locator("#translation-island").boundingBox();
  expect(point.y < face.y || point.y > face.y + face.height).toBe(true);
  await moveCursor(page, { x: 2, y: 2 });
  await expect.poll(() => clickThrough(page)).toBe(true);
  await moveCursor(page, point);
  await expect.poll(() => clickThrough(page)).toBe(false);
  await expect(page.getByRole("combobox", { name: "Search source languages" })).toBeFocused();
});

for (const [locale, targetButton] of [
  ["zh-CN", /^目标语言/],
  ["en", /^To /],
]) {
  test(`the ${locale} island language controls stay on one line in a narrow window`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 340, height: 430 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openOverlay(page, { x: 10, y: 285, width: 320, height: 65 }, locale);
    // The latency gives way, so both names keep their room.
    await page.evaluate(() => window.overlayTest.line(1, 800, "gpu"));
    await expect(page.locator("#translation-island")).toHaveAttribute("data-state", "controls");
    await expect(page.locator(".island-face:not([inert]) .island-meta")).toBeHidden();
    // Pick the longest-named target so the check covers the worst real label.
    await page.getByRole("button", { name: targetButton }).click();
    const options = page.getByRole("listbox").getByRole("option");
    const labels = await options.allTextContents();
    const longest = labels.reduce((a, b) => (b.length > a.length ? b : a));
    await options.filter({ hasText: longest }).first().click();
    const measured = await page.evaluate(() => {
      const lines = (element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
      };
      const text = ["#island-pair .language-name"].flatMap((selector) =>
        [...document.querySelectorAll(selector)]
          .filter((element) => element.getClientRects().length > 0)
          .map((element) => ({
            name: `${selector}: ${element.textContent.trim()}`,
            lines: lines(element),
          })),
      );
      return { text };
    });
    expect(measured.text.some((row) => row.name.includes("language-name"))).toBe(true);
    for (const row of measured.text) expect(row.lines, row.name).toBe(1);
  });
}
