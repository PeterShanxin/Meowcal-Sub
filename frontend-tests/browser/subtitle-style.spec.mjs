import { expect } from "@playwright/test";
import { openOverlay, test } from "./overlay-fixture.mjs";
import { subtitleCatalog } from "../subtitle-catalog.ts";

const defaults = {
  fontSize: 28,
  textColor: "#FFFFFF",
  lightBackground: false,
  plateOpacity: 78,
  plateInitialPosition: "below",
};

/** Opens the Subtitle style page; returns a reader for the settings it saved. */
async function openStyle(page, overlay = {}, targetLanguage = "en-US", family = "sketch") {
  let stored = {
    uiLanguage: "en",
    findSubtitles: false,
    appearance: { family, origin: "chosen" },
    sourceLanguage: "ko-KR",
    targetLanguage,
    overlay: { fontFamily: "Segoe UI", ...defaults, ...overlay },
  };
  await page.route("**/api/**", (route) => route.fulfill({ json: null }));
  await page.route("**/api/settings", (route) => {
    if (route.request().method() === "POST") {
      const { editedOverlayFields = [], overlay: sent } = route.request().postDataJSON();
      const edits = editedOverlayFields.map((field) => [field, sent[field]]);
      stored = { ...stored, overlay: { ...stored.overlay, ...Object.fromEntries(edits) } };
    }
    return route.fulfill({ json: stored });
  });
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
  await page.route("**/api/engine/{status,refresh}", (route) =>
    route.fulfill({ json: { phase: "ready" } }),
  );
  await page.goto("/");
  await expect(page.locator(".language-source")).toBeEnabled();
  await page.getByRole("button", { name: "Subtitle style", exact: true }).click();
  return () => stored.overlay;
}

/** Everything that decides how a subtitle looks. */
const look = (page, root) =>
  page.locator(`${root} .plate-card`).evaluate((card) => {
    const text = card.querySelector(".subtitle-text");
    const pick = (el, names) =>
      Object.fromEntries(names.map((n) => [n, getComputedStyle(el).getPropertyValue(n)]));
    return {
      card: pick(card, [
        ...["background-color", "border-top-color", "border-top-width", "border-top-left-radius"],
        ...["box-shadow", "padding-top", "padding-left", "padding-bottom", "box-sizing"],
      ]),
      text: pick(text, [
        ...["color", "font-family", "font-size", "font-weight", "line-height", "letter-spacing"],
        ...["direction", "text-align", "text-wrap", "overflow-wrap", "unicode-bidi", "translate"],
        ...["text-shadow", "paint-order", "-webkit-text-stroke-width", "-webkit-text-stroke-color"],
      ]),
    };
  });

const outline = (page, root) =>
  page.locator(`${root} .subtitle-text`).evaluate((el) => {
    const color = getComputedStyle(el).getPropertyValue("-webkit-text-stroke-color");
    const alpha = /[,/]\s*([\d.]+)\)$/.exec(color);
    return color.startsWith("rgba") || color.includes("/") ? Number(alpha[1]) : 1;
  });

test("a color is saved, and the plate can change without losing it", async ({ page }) => {
  const saved = await openStyle(page);
  const text = page.locator(".subtitle-preview .subtitle-text");
  await page.locator('.ink-choice[title="Yellow"]').click();
  await expect(text).toHaveCSS("color", "rgb(255, 226, 122)");
  await expect.poll(() => saved().textColor).toBe("#FFE27A");

  await page.getByRole("button", { name: "Light", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Brown" })).toBeChecked();
  await expect(text).toHaveCSS("color", "rgb(94, 67, 0)");
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(page.getByRole("radio", { name: "Yellow" })).toBeChecked();
  await expect.poll(() => saved().lightBackground).toBe(false);
  expect(saved().textColor).toBe("#FFE27A");
});

test("a color edited into the settings file stays until another is picked", async ({ page }) => {
  const saved = await openStyle(page, { textColor: "#00ff00" });
  await expect(page.getByRole("radio", { name: "Custom" })).toBeChecked();
  await page.getByRole("slider", { name: "Text size" }).press("ArrowRight");
  await expect.poll(() => saved().fontSize).toBe(29);
  expect(saved().textColor).toBe("#00ff00");
  await page.locator('.ink-choice[title="White"]').click();
  await expect(page.getByRole("radio", { name: "Custom" })).toHaveCount(0);
});

test("the outline grows as the plate clears and is absent at the default", async ({ page }) => {
  await openStyle(page);
  const slider = page.getByRole("slider", { name: "Background opacity" });
  let last = -1;
  for (const opacity of [100, 78, 77, 60, 40, 20, 0]) {
    await slider.fill(String(opacity));
    await expect(page.locator("output").nth(1)).toHaveText(`${opacity}%`);
    const alpha = await outline(page, ".subtitle-preview");
    if (opacity >= 78) expect(alpha).toBe(0);
    else {
      expect(alpha).toBeGreaterThan(last);
      // Plate and outline together are never thinner than the default plate.
      expect(1 - (1 - opacity / 100) * (1 - alpha)).toBeGreaterThan(0.77);
    }
    last = alpha;
  }
  expect(last).toBe(1);
});

test("reset restores this page and leaves other overlay settings alone", async ({ page }) => {
  const saved = await openStyle(page, {
    fontSize: 40,
    fontFamily: "Georgia",
    textColor: "#8FE3F5",
    lightBackground: true,
    plateOpacity: 10,
    plateInitialPosition: "above",
    showInScreenCapture: true,
  });
  await page.getByRole("button", { name: "Reset to defaults" }).click();
  await expect.poll(saved).toEqual({
    ...defaults,
    fontFamily: "Georgia",
    showInScreenCapture: true,
  });
  await expect(page.getByRole("radio", { name: "White" })).toBeChecked();
});

const placeMenu = (page) => page.locator("meowcal-choice-menu button").first();
const placePictures = (page) => page.getByRole("radio", { name: "Below the subtitle area" });
for (const [family, place] of [
  ["classic", placeMenu],
  ["sketch", placePictures],
]) {
  test(`the keyboard reaches and changes every setting in order in ${family}`, async ({ page }) => {
    const saved = await openStyle(page, {}, "en-US", family);
    await page.getByRole("heading", { name: "Subtitle style" }).focus();
    const tabTo = async (target) => {
      await page.keyboard.press("Tab");
      await expect(target).toBeFocused();
    };
    await tabTo(page.getByRole("slider", { name: "Text size" }));
    await page.keyboard.press("ArrowRight");
    await tabTo(page.getByRole("radio", { name: "White" }));
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("radio", { name: "Yellow" })).toBeFocused();
    await tabTo(page.getByRole("button", { name: "Dark", exact: true }));
    await tabTo(page.getByRole("button", { name: "Light", exact: true }));
    await page.keyboard.press("Enter");
    await tabTo(page.getByRole("slider", { name: "Background opacity" }));
    await page.keyboard.press("ArrowLeft");
    await expect.poll(saved).toMatchObject({
      fontSize: 29,
      textColor: "#FFE27A",
      lightBackground: true,
      plateOpacity: 77,
    });
    await page.keyboard.press("Tab");
    await expect(place(page)).toBeFocused();
    await tabTo(page.getByRole("button", { name: "Reset to defaults" }));
    await page.keyboard.press("Enter");
    await expect.poll(saved).toMatchObject(defaults);
  });
}

for (const [target, text] of [
  ["zh-CN", "先不提时钟塔"],
  ["ja-JP", "時計塔の話はあとで"],
  ["ar", "عاد القارب إلى الميناء"],
  ["th", "เรือกระดาษลอยผ่านสะพานเก่า"],
  ["bo", "ཤོག་གྲུ་ཆུ་ལ་གཡེང་།"],
]) {
  test(`the preview is drawn like the live subtitle in ${target}`, async ({ page, context }) => {
    await openStyle(page, {}, target);
    const live = await context.newPage();
    await openOverlay(live);
    await live.evaluate(
      ({ target, text }) => {
        const { overlayTest } = window;
        overlayTest.emit("overlay-session-started", {
          sessionId: overlayTest.sessionId + 1,
          ocrEngine: "ppOcrV6",
          sourceLanguage: "ko-KR",
          targetLanguage: target,
        });
        overlayTest.line(1, 800, undefined, 1, text);
      },
      { target, text },
    );
    const slider = page.getByRole("slider", { name: "Background opacity" });
    for (const shade of ["Dark", "Light"]) {
      await page.getByRole("button", { name: shade, exact: true }).click();
      for (const plateOpacity of [0, 15, 45, 78, 100]) {
        await slider.fill(String(plateOpacity));
        await live.evaluate((style) => window.overlayTest.emit("overlay-settings-updated", style), {
          plateOpacity,
          lightBackground: shade === "Light",
        });
        const wanted = await look(page, ".subtitle-preview");
        await expect.poll(() => look(live, "#subtitle-plates")).toEqual(wanted);
      }
    }
  });
}

test("the island offers the same colors and saves the one picked", async ({ page }) => {
  await openOverlay(page);
  await page.evaluate(() => window.overlayTest.line());
  await page.getByRole("button", { name: "Subtitle style", exact: true }).click();
  const panel = page.getByRole("dialog", { name: "Subtitle style" });
  await panel.locator('.ink-choice[title="Blue"]').click();
  await expect(page.locator(".subtitle-text")).toHaveCSS("color", "rgb(143, 227, 245)");
  await panel.getByText("Light", { exact: true }).click();
  await expect(panel.getByRole("radio", { name: "Black" })).toBeVisible();
  await expect(page.locator(".subtitle-text")).toHaveCSS("color", "rgb(8, 75, 98)");
  const edits = await page.evaluate(() =>
    window.overlayTest.calls
      .filter((call) => call.command === "save_settings")
      .map((call) => call.args.overlayEdit),
  );
  expect(edits).toEqual([
    { kind: "textColor", value: "#8FE3F5" },
    { kind: "lightBackground", value: true },
  ]);
});

test("a language swap clears the old subtitle from the live region", async ({ page }) => {
  await openOverlay(page);
  await page.evaluate(() => window.overlayTest.line(1, 800, "cpu", 1, "等一下。"));
  const live = page.locator("#subtitle-announcer");
  await expect(live).toHaveText("等一下。");
  await page.locator("#island-pair .language-swap").click();
  await expect(page.locator(".subtitle-text")).toBeHidden();
  await expect(live).toHaveText("");
});

test("only a successful swap or interruption clears both announcements", async ({ page }) => {
  await openOverlay(page, [
    { x: 100, y: 180, width: 350, height: 100 },
    { x: 100, y: 300, width: 350, height: 100 },
  ]);
  const live = page.locator("#subtitle-announcer p");
  await page.evaluate(() => {
    const overlay = window.overlayTest;
    overlay.line(1, 800, "cpu", 1, "First");
    overlay.line(2, 800, "cpu", 2, "Second");
    window.nativeLanguageChange = async () => {
      throw new Error("OCR_UNAVAILABLE");
    };
  });
  const swap = page.locator("#island-pair .language-swap");
  await swap.click();
  await expect(page.getByRole("alert")).toBeVisible();
  await expect(live).toHaveText(["First", "Second"]);
  await page.evaluate(() => delete window.nativeLanguageChange);
  await swap.click();
  await expect(live).toHaveCount(0);
  await page.evaluate(() => {
    const overlay = window.overlayTest;
    overlay.emit("translation-update", {
      sessionId: overlay.sessionId - 1,
      areaId: 2,
      displayState: "translated",
      translated: "Old",
      timestamp: Date.now(),
    });
    overlay.line(3, 800, "cpu", 1, "First");
  });
  await expect(live).toHaveText(["First"]);
  await page.evaluate(() => {
    const overlay = window.overlayTest;
    overlay.emit("translation-interrupted", { sessionId: overlay.sessionId });
  });
  await expect(live).toHaveCount(0);
});

test("a screen reader hears each new subtitle once", async ({ page }) => {
  await openOverlay(page);
  await page.evaluate(() => {
    window.spoken = [];
    new MutationObserver((changes) => {
      for (const node of changes.flatMap((change) => [...change.addedNodes]))
        window.spoken.push(node.textContent);
    }).observe(document.querySelector('#subtitle-announcer[aria-live="polite"]'), {
      childList: true,
    });
  });
  const show = (cueId, original, translated, captureId) =>
    page.evaluate(
      (line) =>
        window.overlayTest.emit("translation-update", {
          sessionId: window.overlayTest.sessionId,
          areaId: 1,
          displayState: "translated",
          timestamp: Date.now(),
          totalMs: 800,
          ...line,
        }),
      { cueId, original, translated, captureId },
    );
  await show(1, "行こう", "Let's go.", 1);
  await show(1, "行こう", "We should go.", 2);
  await show(2, "待って", "Wait.", 3);
  await expect(page.locator(".subtitle-text")).toHaveText("Wait.");
  await expect.poll(() => page.evaluate(() => window.spoken)).toEqual(["Let's go.", "Wait."]);
  await page.evaluate(() => window.overlayTest.setAreas([]));
  await expect(page.locator("#subtitle-announcer p")).toHaveCount(0);
});

test("a color picked elsewhere can be replaced by the one still marked here", async ({ page }) => {
  const saved = await openStyle(page);
  const sent = page.waitForRequest(
    (request) => request.url().endsWith("/api/settings") && request.method() === "POST",
  );
  await page.locator('.ink-choice[title="White"]').click();
  expect((await sent).postDataJSON().editedOverlayFields).toEqual(["textColor"]);
  expect(saved().textColor).toBe("#FFFFFF");
});

test("a contrast theme keeps the letters open and marks the chosen color", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await openStyle(page, { plateOpacity: 0 });
  await expect(page.locator(".subtitle-preview .subtitle-text")).toHaveCSS(
    "-webkit-text-stroke-width",
    "0px",
  );
  await expect(page.locator('.ink-choice[title="White"] .ink-sample')).toHaveCSS(
    "outline-style",
    "solid",
  );
  await expect(page.locator('.ink-choice[title="Yellow"] .ink-sample')).toHaveCSS(
    "outline-style",
    "none",
  );
});
