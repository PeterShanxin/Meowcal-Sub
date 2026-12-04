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
  await expect(page.getByRole("dialog").getByText(/Unavailable source languages/)).toBeVisible();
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
  await expect(page.locator(".island-face:not([inert]) .island-time")).toHaveText("0.3 s");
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
});

test("Chinese picker reports a failed change and honors reduced motion on close", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const pair = await controls(page, "zh-CN");
  await pair.click();
  await expect(page.getByRole("dialog", { name: "翻译语言" })).toBeVisible();
  await page.evaluate(
    () =>
      (window.nativeLanguageChange = async () => {
        throw new Error("Fixture OCR unavailable");
      }),
  );
  await page.getByRole("button", { name: "互换" }).click();
  await expect(page.getByRole("alert")).toContainText("Fixture OCR unavailable");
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
