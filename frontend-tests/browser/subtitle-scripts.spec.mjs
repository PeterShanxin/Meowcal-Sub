import { expect } from "@playwright/test";
import { openOverlay, test } from "./overlay-fixture.mjs";

const region = { x: 50, y: 100, width: 560, height: 80 };

async function start(page, targetLanguage, translated, sessionId = 1) {
  await page.evaluate(
    ({ targetLanguage, translated, sessionId }) => {
      window.overlayTest.emit("overlay-session-started", {
        sourceLanguage: targetLanguage === "en" ? "ja-JP" : "en-US",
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
  const text = page.locator(".subtitle-text");
  await start(page, "ar", "عادت سفينة Luma 27.");
  await expect(text).toHaveAttribute("dir", "rtl");
  await expect(text).toHaveAttribute("lang", "ar");
  await expect(text).toHaveCSS("unicode-bidi", "isolate");
  await start(page, "zh-TW", "紙船經過舊橋。", 2);
  await expect(text).toHaveAttribute("lang", "zh-Hant");
  await expect(text).toHaveAttribute("dir", "ltr");
  // The island describes the language pair in the interface language.
  await expect(
    page.locator(".island-face:not([inert]) #island-pair .language-target .language-name"),
  ).toHaveText("Traditional Chinese");
});

test("a custom font keeps the target script fallback after it", async ({ page }) => {
  await openOverlay(page, region, "en", true, false);
  await start(page, "ja-JP", "紙の舟が橋を渡る。");
  await page.evaluate(() =>
    window.overlayTest.emit("overlay-settings-updated", { fontFamily: "Georgia" }),
  );
  await expect(page.locator(".subtitle-text")).toHaveCSS(
    "font-family",
    /Georgia.*,.*Segoe UI.*,.*Yu Gothic UI/,
  );
});

test("Tibetan scales with the saved size and restores it for the next script", async ({ page }) => {
  await openOverlay(page, region, "en", true, false);
  const text = page.locator(".subtitle-text");
  await start(page, "bo", "ཤོག་གྲུ་ཆུ་ལ་གཡེང་། ".repeat(6).trim());
  for (const size of [28, 48, 20]) {
    await page.evaluate((fontSize) => {
      window.overlayTest.emit("overlay-settings-updated", { fontSize });
    }, size);
    const layout = await text.evaluate((el) => {
      const plate = el.closest(".subtitle-container");
      const card = el.closest(".plate-card");
      const box = card.getBoundingClientRect();
      const style = getComputedStyle(card);
      const top = box.top + card.clientTop + parseFloat(style.paddingTop);
      return {
        size: parseFloat(getComputedStyle(el).fontSize),
        raised: el.getBoundingClientRect().top < top,
        width: plate.getBoundingClientRect().width,
        overflow: el.scrollWidth - el.clientWidth,
      };
    });
    expect(layout.size).toBeGreaterThan(size);
    expect(layout.raised).toBe(true);
    expect(layout.width).toBe(560);
    expect(layout.overflow).toBe(0);
  }
  await start(page, "en", "The paper boat sailed on.", 2);
  await expect(text).toHaveCSS("font-size", "20px");
});

test("the plate clears its target between Arabic and English sessions", async ({ page }) => {
  await openOverlay(page, region, "en", true, false);
  const text = page.locator(".subtitle-text");
  expect.soft(await text.getAttribute("lang")).toBeNull();
  await expect(text).toHaveAttribute("dir", "auto");
  await start(page, "ar", "عادت سفينة Luma 27.");
  await page.evaluate(() =>
    window.overlayTest.emit("overlay-settings-updated", { fontFamily: "Georgia" }),
  );
  await expect(text).toHaveAttribute("lang", "ar");
  await expect(text).toHaveAttribute("dir", "rtl");
  await page.getByRole("button", { name: "Exit translation", exact: true }).click();
  await page.evaluate(() => window.overlayTest.emit("overlay-visibility", false));
  expect(await text.getAttribute("lang")).toBeNull();
  await expect(text).toHaveAttribute("dir", "auto");
  await expect(text).toHaveCSS("font-family", '"Segoe UI", sans-serif');
  await page.evaluate(() => {
    window.overlayTest.pendingExit();
    window.overlayTest.emit("overlay-visibility", true);
  });
  await start(page, "en", "The paper boat sailed on.", 2);
  await expect(text).toHaveAttribute("lang", "en");
  await expect(text).toHaveAttribute("dir", "ltr");
  await expect(text).toHaveCSS("font-family", /Georgia.*,.*Segoe UI/);
});

for (const [tag, phrase, digits] of [
  ["th", "เรือกระดาษลอยผ่านสะพานเก่า", "๑๒๓"],
  ["km", "ទូកក្រដាសអណ្តែតក្រោមស្ពានចាស់", "១២៣"],
  ["my", "စက္ကူလှေကတံတားအောက်ကိုဖြတ်သွားတယ်", "၁၂၃"],
]) {
  test(`${tag} wraps words and an unbroken number inside a 560 px plate`, async ({ page }) => {
    await openOverlay(page, region, "en", true, false);
    await start(page, tag, phrase.repeat(4) + digits.repeat(25));
    const box = await page.locator(".subtitle-text").evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const bounds = el.closest(".subtitle-container").getBoundingClientRect();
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
