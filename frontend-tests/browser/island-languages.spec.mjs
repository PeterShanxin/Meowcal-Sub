import { expect } from "@playwright/test";
import { clickThrough, moveCursor, openOverlay, test } from "./overlay-fixture.mjs";

async function controls(page, locale = "en") {
  await page.clock.install();
  await openOverlay(page, { x: 220, y: 400, width: 490, height: 90 }, locale);
  await page.evaluate(() => window.overlayTest.line(1, 1500));
  await expect(page.locator("#island-pair")).toBeHidden();
  await page.clock.runFor(3100);
  return page.locator("#island-pair");
}

for (const engine of ["ppOcrV6", "windows"]) {
  test(`a missing Korean reader installs during the session via ${engine === "windows" ? "Windows" : "the pack"}`, async ({
    page,
  }) => {
    await openOverlay(page, undefined, "en", true, false);
    await page.evaluate((engine) => {
      window.overlayTest.start(1, undefined, engine);
      const original = window.TauriBridge.invoke;
      let installed = false;
      window.TauriBridge.invoke = async (command, params) => {
        if (command === "install_ocr_language" || command === "install_source_pack") {
          window.overlayTest.install = { command, params };
          installed = true;
          return;
        }
        if (installed && engine === "windows" && command === "get_ocr_languages")
          return ["ja-JP", "en-US", "ko-KR"];
        const response = await original(command, params);
        if (installed && engine !== "windows" && command === "get_subtitle_languages") {
          const catalog = structuredClone(response);
          catalog
            .find((entry) => entry.tag === "ko")
            .readers.find((r) => r.id === "korean").installed = true;
          return catalog;
        }
        return response;
      };
    }, engine);
    await page.locator("#island-pair").click();
    const source = page.getByRole("button", { name: /^From / });
    await source.click();
    await expect(page.getByRole("combobox", { name: "Search source languages" })).toBeFocused();
    await expect(page.getByRole("listbox").getByRole("option", { name: "Korean" })).toBeEnabled();
    await page.keyboard.press("Escape");
    await page
      .getByRole("combobox", { name: "Missing recognition language" })
      .selectOption("ko-KR");
    await page.getByRole("button", { name: "Install", exact: true }).click();
    expect(await page.evaluate(() => window.overlayTest.install)).toEqual(
      engine === "windows"
        ? { command: "install_ocr_language", params: { languageTag: "ko-KR" } }
        : { command: "install_source_pack", params: { language: "ko-KR" } },
    );
    await expect(source).toBeVisible();
    await expect(
      page
        .getByRole("combobox", { name: "Missing recognition language" })
        .locator('option[value="ko-KR"]'),
    ).toHaveCount(0);
    await source.click();
    await expect(page.getByRole("listbox").getByRole("option", { name: "Korean" })).toBeEnabled();
    expect(
      await page.evaluate(() =>
        window.overlayTest.calls.some((call) => call.command === "exit_translation"),
      ),
    ).toBe(false);
  });
}

test("both sides apply immediately, swap on collision, and reset the plate and median", async ({
  page,
}) => {
  const pair = await controls(page);
  await expect(pair).toHaveAccessibleName("Japanese to Simplified Chinese");
  await pair.click();
  const from = page.getByRole("button", { name: /^From / });
  const to = page.getByRole("button", { name: /^To / });
  await from.click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(22);
  await expect(
    page.getByRole("listbox").getByRole("option", { name: "Japanese", selected: true }),
  ).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Missing recognition language" })).toBeVisible();
  await page.getByRole("listbox").getByRole("option", { name: "Simplified Chinese" }).click();
  await expect(to).toContainText("Japanese");
  await expect(page.locator("#subtitle-text")).toBeEmpty();
  await to.click();
  await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(36);
  await page.getByRole("listbox").getByRole("option", { name: "German" }).click();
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
  await page.keyboard.press("Escape");
  await expect(pair).toHaveAccessibleName("German to Simplified Chinese");
  await expect(pair).toBeFocused();
  await expect(pair).toHaveClass(/flash/);
  await expect(page.locator(".island-face:not([inert]) .island-time")).toHaveText("Latency 0.3 s");
  await page.clock.runFor(1200);
  await expect(pair).not.toHaveClass(/flash/);
});

test("clicks on overlay surfaces and real document focus loss dismiss the picker", async ({
  page,
}) => {
  const pair = await controls(page);
  await pair.click();
  await page.locator("#subtitle-container").click();
  await expect(pair).toBeVisible();
  await pair.click();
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

test("an idle picker folds with the frame and returns to compact controls", async ({ page }) => {
  const pair = await controls(page);
  await pair.click();
  await page.evaluate(() =>
    window.overlayTest.emit("subtitle-activity", { sessionId: 1, captureId: 8, state: "waiting" }),
  );
  await moveCursor(page, { x: 0, y: 0 });
  await page.mouse.move(0, 0);
  await page.clock.runFor(4900);
  await expect(page.locator("#translation-island")).toBeHidden();
  await moveCursor(page, { x: 220, y: 400 });
  await page.clock.runFor(700);
  await expect(pair).toBeVisible();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.locator("#translation-island")).toHaveAttribute("data-state", "waiting");
});

test("Chinese picker reports a failed change and honors reduced motion on close", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const pair = await controls(page, "zh-CN");
  const line = await page.locator("#subtitle-text").textContent();
  expect(line).toBeTruthy();
  await pair.click();
  await expect(page.getByRole("dialog", { name: "翻译语言" })).toBeVisible();
  await page.evaluate(
    () =>
      (window.nativeLanguageChange = async () => {
        throw { code: "OCR_UNAVAILABLE", detail: "Fixture OCR unavailable" };
      }),
  );
  await page.getByRole("button", { name: "互换" }).click();
  await expect(page.getByRole("alert")).toContainText("无法启动该源语言的文字识别");
  await expect(page.locator("#subtitle-text")).toHaveText(line);
  await expect(page.getByRole("button", { name: /源语言.*日语/ })).toBeVisible();
  await page.evaluate(() => delete window.nativeLanguageChange);
  await page.getByRole("button", { name: "互换" }).click();
  await page.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(pair).toContainText("简体中文");
  await expect(pair).not.toHaveClass(/flash/);
});

test("rapid picks keep the final intent while a previous change is pending", async ({ page }) => {
  const pair = await controls(page);
  await pair.click();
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
  await expect(page.locator("#subtitle-text")).toBeEmpty();
  await page.evaluate(() => window.overlayTest.emit("overlay-focus-lost"));
  await expect(pair).toHaveAccessibleName("Spanish to Japanese");
});

test("arrow navigation crosses the opposite language without applying a pick", async ({ page }) => {
  const pair = await controls(page);
  await pair.click();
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
    const status = button.closest(".island-row").querySelector('[role="status"]');
    return status.getBoundingClientRect().left - button.getBoundingClientRect().right;
  });
  expect(gap).toBeGreaterThanOrEqual(0);
  await pair.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  // This session uses Windows OCR. German still appears in the source list and the installer.
  await page.getByRole("button", { name: /^From / }).click();
  await expect(page.getByRole("listbox").getByRole("option", { name: "German" })).toBeEnabled();
  await page.keyboard.press("Escape");
  const missing = page.getByRole("combobox", { name: "Missing recognition language" });
  await expect(missing.locator('option[value="de-DE"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(waiting).toBeVisible();
  await expect(pair).toBeFocused();
  await pair.click();
  await page.getByRole("button", { name: /^To / }).click();
  await page.getByRole("listbox").getByRole("option", { name: "German" }).click();
  await page.getByRole("button", { name: /^To / }).click();
  await expect(page.getByRole("listbox").getByRole("option", { name: "Japanese" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Swap" }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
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
  await page.locator("#island-pair").click();
  await page.getByRole("button", { name: /^From / }).click();
  const list = page.getByRole("listbox");
  const bounds = await list.boundingBox();
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(560);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(430);
  const point = { x: bounds.x + 16, y: bounds.y + bounds.height - 6 };
  const face = await page.locator("#translation-island").boundingBox();
  expect(point.y).toBeGreaterThan(face.y + face.height);
  await moveCursor(page, { x: 2, y: 2 });
  await expect.poll(() => clickThrough(page)).toBe(true);
  await moveCursor(page, point);
  await expect.poll(() => clickThrough(page)).toBe(false);
  await expect(page.getByRole("combobox", { name: "Search source languages" })).toBeFocused();
});

for (const [locale, dialog, targetButton, pack] of [
  ["zh-CN", "翻译语言", /^目标语言/, "虚构识别包（7.9MB）"],
  ["en", "Translation languages", /^To /, "Fictional Recognition Pack (7.9 MB)"],
]) {
  test(`the ${locale} island language controls stay on one line in a narrow window`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 340, height: 430 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openOverlay(page, { x: 10, y: 285, width: 320, height: 65 }, locale);
    await page.locator("#island-pair").click();
    await expect(page.getByRole("dialog", { name: dialog })).toBeVisible();
    // Pick the longest-named target so the check covers the worst real label.
    await page.getByRole("button", { name: targetButton }).click();
    const options = page.getByRole("listbox").getByRole("option");
    const labels = await options.allTextContents();
    const longest = labels.reduce((a, b) => (b.length > a.length ? b : a));
    await options.filter({ hasText: longest }).first().click();
    await page.evaluate((pack) => {
      const hint = document.querySelector(".picker-pack-hint");
      hint.querySelector("select").innerHTML = `<option>${pack}</option>`;
      hint.hidden = false;
    }, pack);
    const measured = await page.evaluate(() => {
      const lines = (element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size;
      };
      const text = [
        "#island-pair span",
        ".island-picker .language-name",
        ".island-picker .language-caption",
        ".picker-head strong",
        ".picker-pack-hint label > span",
        ".picker-pack-hint button",
      ].flatMap((selector) =>
        [...document.querySelectorAll(selector)]
          .filter((element) => element.getClientRects().length > 0)
          .map((element) => ({
            name: `${selector}: ${element.textContent.trim()}`,
            lines: lines(element),
          })),
      );
      const select = document.querySelector(".picker-pack-hint select").getBoundingClientRect();
      const install = document.querySelector("#island-install-pack").getBoundingClientRect();
      const label = document
        .querySelector(".picker-pack-hint label > span")
        .getBoundingClientRect();
      return {
        text,
        selectHeight: select.height,
        sameRow: Math.abs(select.top + select.height / 2 - (install.top + install.height / 2)) < 4,
        labelAbove: label.bottom <= select.top + 1,
      };
    });
    expect(measured.text.some((row) => row.name.includes("language-name"))).toBe(true);
    for (const row of measured.text) expect(row.lines, row.name).toBe(1);
    expect(measured.selectHeight).toBeLessThan(30);
    // The pack select and its install button share one row under the label.
    expect(measured.sameRow).toBe(true);
    expect(measured.labelAbove).toBe(true);
    const face = await page.locator("#translation-island").boundingBox();
    const hint = await page.locator(".picker-pack-hint").boundingBox();
    expect(hint.x + hint.width).toBeLessThanOrEqual(face.x + face.width + 1);
  });
}
