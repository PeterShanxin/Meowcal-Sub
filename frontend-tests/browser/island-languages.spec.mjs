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

test("a missing recognition pack can be installed without leaving the session", async ({
  page,
}) => {
  await openOverlay(page);
  await page.evaluate(() => {
    const original = window.TauriBridge.invoke;
    let installed = false;
    window.TauriBridge.invoke = async (command, params) => {
      if (command === "install_ocr_language" && params.languageTag === "ko-KR") {
        installed = true;
        return;
      }
      if (installed && command === "get_ocr_languages") return ["ja-JP", "en-US", "ko-KR"];
      return original(command, params);
    };
  });
  await page.locator("#island-pair").click();
  const source = page.getByRole("radiogroup", { name: "From" });
  await expect(source.getByRole("radio", { name: "Korean" })).toBeDisabled();
  await page.getByRole("combobox", { name: "Missing recognition language" }).selectOption("ko-KR");
  await page.getByRole("button", { name: "Install", exact: true }).click();
  await expect(source.getByRole("radio", { name: "Korean" })).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.overlayTest.calls.some((call) => call.command === "exit_translation"),
    ),
  ).toBe(false);
});

test("both columns apply immediately, swap on collision, and reset the plate and median", async ({
  page,
}) => {
  const pair = await controls(page);
  await expect(pair).toHaveAccessibleName("Japanese to Chinese (Simplified)");
  await pair.click();
  const from = page.getByRole("radiogroup", { name: "From" });
  const to = page.getByRole("radiogroup", { name: "To" });
  await expect(from.getByRole("radio")).toHaveCount(8);
  await expect(to.getByRole("radio")).toHaveCount(8);
  await expect(from.getByRole("radio", { name: "Japanese" })).toBeChecked();
  await expect(from.getByRole("radio", { name: "Korean" })).toBeDisabled();
  await expect(page.getByRole("combobox", { name: "Missing recognition language" })).toBeVisible();
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Install", exact: true }),
  ).toBeEnabled();
  await from.getByRole("radio", { name: "Chinese (Simplified)" }).check();
  await expect(to.getByRole("radio", { name: "Japanese" })).toBeChecked();
  await expect(page.locator("#subtitle-text")).toBeEmpty();
  await to.getByRole("radio", { name: "German" }).check();
  await page.getByRole("button", { name: "Swap" }).click();
  await expect(from.getByRole("radio", { name: "German" })).toBeChecked();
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
  await expect(pair).toHaveAccessibleName("German to Chinese (Simplified)");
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
  await expect(
    page.getByRole("radiogroup", { name: "源语言" }).getByRole("radio", { name: "日语" }),
  ).toBeChecked();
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
  const to = page.getByRole("radiogroup", { name: "To" });
  await to.getByRole("radio", { name: "French" }).check();
  await to.getByRole("radio", { name: "Spanish" }).check();
  await to.getByRole("radio", { name: "Japanese" }).check();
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
  const from = page.getByRole("radiogroup", { name: "From" });
  const radio = (name) => from.getByRole("radio", { name, exact: true });
  const calls = () =>
    page.evaluate(
      () =>
        window.overlayTest.calls.filter((call) => call.command === "change_translation_languages")
          .length,
    );
  await radio("Japanese").focus();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(radio("Chinese (Simplified)")).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(radio("German")).toBeFocused();
  expect(await calls()).toBe(0);
  await expect(radio("Japanese")).toBeChecked();
  await page.keyboard.press("Enter");
  await expect(radio("German")).toBeChecked();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  await expect(radio("Chinese (Simplified)")).toBeChecked();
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
  // Home now prefers PP-OCRv6, but this session started with Windows OCR.
  await expect(
    page.getByRole("radiogroup", { name: "From" }).getByRole("radio", { name: "German" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(waiting).toBeVisible();
  await expect(pair).toBeFocused();
  await pair.click();
  await page.getByRole("button", { name: "Swap" }).click();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(pair).toHaveAccessibleName("Chinese (Simplified) to Japanese");
  await expect(waiting).toBeVisible();
  await page.evaluate(() => window.overlayTest.line(1, 600));
  await expect(page.locator("#translation-island")).toHaveAttribute("data-state", "controls");
});
