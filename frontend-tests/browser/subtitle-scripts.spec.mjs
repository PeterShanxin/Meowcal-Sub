import { expect } from "@playwright/test";
import { openOverlay, test } from "./overlay-fixture.mjs";

const region = { x: 50, y: 100, width: 560, height: 80 };

async function start(page, targetLanguage, translated, sessionId = 1) {
  await page.evaluate(
    ({ targetLanguage, translated, sessionId }) => {
      window.overlayTest.emit("overlay-session-started", {
        sourceLanguage: "en-US",
        targetLanguage,
        sessionId,
        ocrEngine: "ppOcrV6",
      });
      window.overlayTest.emit("translation-update", {
        sessionId,
        captureId: 1,
        displayState: "translated",
        translated,
      });
    },
    { targetLanguage, translated, sessionId },
  );
}

test("a new session uses the catalog script and canonical tag on the plate", async ({ page }) => {
  await openOverlay(page, region, "en", true, false);
  const text = page.locator("#subtitle-text");
  await start(page, "ar", "عادت سفينة Luma 27.");
  await expect(text).toHaveAttribute("dir", "rtl");
  await expect(text).toHaveAttribute("lang", "ar");
  await expect(text).toHaveCSS("unicode-bidi", "isolate");
  await start(page, "zh-TW", "紙船經過舊橋。", 2);
  await expect(text).toHaveAttribute("lang", "zh-Hant");
  await expect(text).toHaveAttribute("dir", "ltr");
  // The island describes the language pair in the interface language.
  await expect(page.locator(".island-face:not([inert]) .island-target")).toHaveText(
    "Traditional Chinese",
  );
});

test("a custom font keeps the target script fallback after it", async ({ page }) => {
  await openOverlay(page, region, "en", true, false);
  await start(page, "ja-JP", "紙の舟が橋を渡る。");
  await page.evaluate(() =>
    window.overlayTest.emit("overlay-settings-updated", { fontFamily: "Georgia" }),
  );
  await expect(page.locator("#subtitle-text")).toHaveCSS(
    "font-family",
    /Georgia.*,.*Segoe UI.*,.*Yu Gothic UI/,
  );
});

for (const [tag, phrase, digits] of [
  ["th", "เรือกระดาษลอยผ่านสะพานเก่า", "๑๒๓"],
  ["km", "ទូកក្រដាសអណ្តែតក្រោមស្ពានចាស់", "១២៣"],
  ["my", "စက္ကူလှေကတံတားအောက်ကိုဖြတ်သွားတယ်", "၁၂၃"],
]) {
  test(`${tag} wraps words and an unbroken number inside a 560 px plate`, async ({ page }) => {
    await openOverlay(page, region, "en", true, false);
    await start(page, tag, phrase.repeat(4) + digits.repeat(25));
    const box = await page.locator("#subtitle-text").evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const bounds = el.parentElement.getBoundingClientRect();
      const lines = [...range.getClientRects()];
      return {
        width: bounds.width,
        rows: lines.length,
        fits: lines.every(
          (r) => r.left >= bounds.left && r.right <= bounds.right && r.bottom <= bounds.bottom,
        ),
      };
    });
    expect(box.width).toBe(560);
    expect(box.rows).toBeGreaterThan(2);
    expect(box.fits).toBe(true);
  });
}
