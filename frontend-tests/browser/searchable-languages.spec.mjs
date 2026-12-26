import { expect, test } from "@playwright/test";
import { subtitleCatalog } from "../subtitle-catalog.ts";

async function openHome(
  page,
  settings = {},
  { ocrLanguages = ["ja-JP", "en-US", "zh-CN"], catalog = subtitleCatalog } = {},
) {
  let stored = {
    uiLanguage: "en",
    findSubtitles: false,
    sourceLanguage: "ja-JP",
    targetLanguage: "en-US",
    ...settings,
  };
  await page.route("**/api/settings", (route) => {
    if (route.request().method() === "POST") stored = route.request().postDataJSON();
    return route.fulfill({ json: stored });
  });
  await page.route("**/api/subtitle-languages", (route) => route.fulfill({ json: catalog }));
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ocrLanguages }));
  await page.route("**/api/engine/{status,refresh}", (route) =>
    route.fulfill({ json: { phase: "ready" } }),
  );
  await page.goto("/");
  await expect(page.locator(".language-source")).toBeEnabled();
  return () => stored;
}

test("a missing pack shows its download size and a successful install enables Start", async ({
  page,
}) => {
  const catalog = structuredClone(subtitleCatalog);
  const pack = catalog.find((l) => l.tag === "ru").readers[0];
  await page.route("**/api/ocr/install-pack", (route) => {
    expect(route.request().postDataJSON()).toEqual({ language: "ru" });
    pack.installed = true;
    return route.fulfill({ json: null });
  });
  await openHome(page, { sourceLanguage: "ru" }, { catalog, ocrLanguages: [] });
  await expect(page.locator(".support-line")).toHaveCount(0);
  await page
    .getByRole("button", { name: `Install reader (${(pack.size / 1e6).toFixed(1)} MB)` })
    .click();
  await expect(page.getByRole("button", { name: "Select subtitle area" })).toBeEnabled();
});

test("a live Automatic fallback hint stays dismissed across reloads", async ({ page }) => {
  await openHome(page, { sourceLanguage: "ru" });
  const fallback = () =>
    page.evaluate(() =>
      document.querySelector("meowcal-app").controller.publish({
        running: true,
        readerSession: {
          sourceLanguage: "ru",
          profile: "automatic",
          reader: "windows:ru-RU",
          reason: "packMissing",
          choiceOrigin: "user",
        },
      }),
    );
  await fallback();
  await expect(page.getByRole("button", { name: /Install reader/ })).toBeVisible();
  await expect(page.getByText(/of clear subtitle lines/)).toHaveCount(0);
  await expect(
    page.getByText("Reading with Windows OCR because its reader pack is not installed."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Dismiss", exact: true }).click();
  await page.reload();
  await expect(page.locator(".language-source")).toBeEnabled();
  await fallback();
  await expect(page.getByRole("button", { name: /Install reader/ })).toHaveCount(0);
  await expect(
    page.getByText("Reading with Windows OCR because its reader pack is not installed."),
  ).toBeVisible();
});

test("Subtitle style previews the target language using the stored font", async ({ page }) => {
  await openHome(page, { targetLanguage: "he", overlay: { fontFamily: "Georgia" } });
  await page.getByRole("button", { name: "Subtitle style", exact: true }).click();
  const sample = page.locator(".subtitle-preview .subtitle-text");
  await expect(sample).toHaveAttribute("lang", "he");
  await expect(sample).toHaveAttribute("dir", "rtl");
  await expect(sample).toHaveText(/\p{Script=Hebrew}/u);
  await expect(sample).toHaveCSS("font-family", /Georgia.*,.*Segoe UI/);
});

test("the Tibetan preview grows while the size control keeps its saved value", async ({ page }) => {
  const stored = await openHome(page, { targetLanguage: "bo", overlay: { fontSize: 32 } });
  await page.getByRole("button", { name: "Subtitle style", exact: true }).click();
  const preview = page.locator(".subtitle-preview .subtitle-text");
  await expect(preview).toHaveAttribute("lang", "bo");
  await expect(preview).toHaveText(/\p{Script=Tibetan}/u);
  const rendered = await preview.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(rendered).toBeGreaterThan(32);
  await expect(page.getByRole("slider", { name: "Text size" })).toHaveValue("32");
  expect(stored().overlay.fontSize).toBe(32);
});

test("search finds the localized name, registry English name, endonym, tag and alias", async ({
  page,
}) => {
  await openHome(page, { uiLanguage: "zh-CN" });
  await page.getByRole("button", { name: /翻译为/ }).click();
  const search = page.getByRole("combobox", { name: "搜索目标语言" });
  for (const query of ["德语", "German", "Deutsch", "de", "de-DE"]) {
    await search.fill(query);
    await expect(page.getByRole("option", { name: "德语" })).toBeVisible();
  }
  await search.fill("zzzz");
  await expect(page.getByRole("status").filter({ hasText: "未找到匹配的语言" })).toBeVisible();
  await search.press("Enter");
  await expect(search).toBeFocused();
});

for (const [tag, name] of [
  ["mn", "Mongolian"],
  ["kk", "Kazakh"],
]) {
  test(`Home keeps a saved ${name} target but omits it from choices and recents`, async ({
    page,
  }) => {
    await page.addInitScript((tag) => {
      localStorage.setItem("meowcal.recentLanguages.target", JSON.stringify([tag, "id"]));
    }, tag);
    const stored = await openHome(page, { targetLanguage: tag });
    const button = page.getByRole("button", { name: /Translate into/ });
    await expect(button).toContainText(name);
    await button.click();
    const choices = page.getByRole("option");
    await expect(choices).toHaveCount(36);
    await expect(choices.first()).toHaveText("Indonesian");
    await page.getByRole("combobox", { name: "Search target languages" }).fill(name);
    await expect(choices).toHaveCount(0);
    await page.keyboard.press("Escape");
    expect(stored().targetLanguage).toBe(tag);
  });
}

test("typing opens search and keyboard choices survive reload, with recent languages first on each side", async ({
  page,
}) => {
  const stored = await openHome(page);
  const source = page.getByRole("button", { name: /Original subtitles/ });
  const target = page.getByRole("button", { name: /Translate into/ });
  await source.focus();
  await page.keyboard.type("fran");
  const search = page.getByRole("combobox", { name: "Search source languages" });
  await expect(search).toHaveValue("fran");
  await search.press("Enter");
  await expect(source).toBeFocused();
  await target.click();
  await page.getByRole("option", { name: "German" }).click();
  await expect
    .poll(() => [stored().sourceLanguage, stored().targetLanguage])
    .toEqual(["fr-FR", "de-DE"]);
  await page.reload();
  await expect(source).toContainText("French");
  await expect(target).toContainText("German");
  await source.click();
  await expect(page.getByRole("option").first()).toHaveText("French");
  await expect(page.getByRole("option", { selected: true })).toHaveText("French");
  await search.press("ArrowDown");
  const active = await search.getAttribute("aria-activedescendant");
  await expect(page.locator(`[id="${active}"]`)).toHaveText("Simplified Chinese");
  await expect(page.getByRole("option", { selected: true })).toHaveText("French");
  await search.press("Escape");
  await target.click();
  await expect(page.getByRole("option").first()).toHaveText("German");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Swap languages" }).click();
  await expect
    .poll(() => [stored().sourceLanguage, stored().targetLanguage])
    .toEqual(["de-DE", "fr-FR"]);
});

test("Windows OCR offers all eight sources and Home can install Korean before starting", async ({
  page,
}) => {
  const ocrLanguages = [];
  await page.route("**/api/ocr/install-language", (route) => {
    ocrLanguages.push(route.request().postDataJSON().languageTag);
    return route.fulfill({ json: { success: true } });
  });
  const stored = await openHome(
    page,
    { translation: { ocr: { engine: "windows" } } },
    { ocrLanguages },
  );
  await page.getByRole("button", { name: /Original subtitles/ }).click();
  await expect(page.getByRole("option")).toHaveText([
    "Simplified Chinese",
    "Traditional Chinese",
    "Japanese",
    "Korean",
    "English",
    "Spanish",
    "French",
    "German",
    "Portuguese",
    "Italian",
    "Dutch",
    "Czech",
    "Polish",
    "Malay",
    "Indonesian",
    "Filipino",
    "Russian",
    "Ukrainian",
    "Kazakh",
    "Mongolian",
    "Thai",
    "Tamil",
  ]);
  await page.getByRole("option", { name: "Korean" }).click();
  await expect.poll(() => stored().sourceLanguage).toBe("ko-KR");
  await expect(
    page.getByRole("heading", { name: "Install the recognition language" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Install recognition language" }).click();
  await expect(page.getByRole("button", { name: "Select subtitle area" })).toBeEnabled();
  expect(ocrLanguages).toEqual(["ko-KR"]);
});

test("Swap and the matching target choice stay enabled before Windows OCR is installed", async ({
  page,
}) => {
  const stored = await openHome(
    page,
    {
      translation: { ocr: { engine: "windows" } },
      targetLanguage: "ko",
    },
    { ocrLanguages: [] },
  );
  await page.getByRole("button", { name: /Translate into/ }).click();
  await expect(page.getByRole("option", { name: "Japanese" })).toBeEnabled();
  await page.keyboard.press("Escape");
  const swap = page.getByRole("button", { name: "Swap languages" });
  await expect(swap).toBeEnabled();
  await swap.click();
  await expect
    .poll(() => [stored().sourceLanguage, stored().targetLanguage])
    .toEqual(["ko-KR", "ja-JP"]);
  await expect(page.getByRole("button", { name: "Install recognition language" })).toBeEnabled();
});

for (const [locale, reason] of [
  ["en", "Cannot swap. No reader for the target language."],
  ["zh-CN", "无法互换。目标语言无可用的字幕识别器。"],
]) {
  test(`Swap explains a target-only language in ${locale}`, async ({ page }) => {
    const catalog = subtitleCatalog.map((entry) =>
      entry.tag === "de" ? { ...entry, canRead: false, readers: [] } : entry,
    );
    const stored = await openHome(page, { uiLanguage: locale, targetLanguage: "de" }, { catalog });
    await page.locator(".language-source").click();
    await expect(page.getByRole("option", { name: /German|德语/ })).toHaveCount(0);
    await page.keyboard.press("Escape");
    const swap = page.locator(".language-swap");
    await expect(swap).toBeDisabled();
    await expect(page.locator(".home-description").filter({ hasText: reason })).toHaveCount(0);
    await expect(swap).toHaveAccessibleDescription(reason);
    const tip = page.getByRole("tooltip");
    await expect(tip).toHaveCount(0);
    await swap.hover();
    await expect(tip).toHaveText(reason);
    await page.mouse.move(1, 1);
    await expect(tip).toHaveCount(0);
    await page.locator(".language-source").focus();
    await page.keyboard.press("Tab");
    await expect(swap).toBeFocused();
    await expect(tip).toHaveText(reason);
    await page.keyboard.press("Escape");
    await expect(tip).toHaveCount(0);
    await swap.press("Enter");
    expect(stored().targetLanguage).toBe("de");
  });
}

for (const [width, height] of [
  [1000, 700],
  [560, 430],
]) {
  test(`both panels stay in the ${width} × ${height} window without moving Home`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openHome(page);
    const geometry = () =>
      page.evaluate(() => {
        const home = document.querySelector(".home-screen"),
          action = document.querySelector(".home-action");
        return [
          document.scrollingElement.scrollHeight,
          home.scrollHeight,
          home.scrollTop,
          action.getBoundingClientRect().y,
        ];
      });
    await page.locator(".home-screen").evaluate((el) =>
      Promise.all(
        el
          .getAnimations({ subtree: true })
          .filter((a) => a.effect.getTiming().iterations !== Infinity)
          .map((a) => a.finished),
      ),
    );
    const initial = await geometry();
    for (const side of ["source", "target"]) {
      const button = page.locator(`.language-${side}`);
      await button.click();
      const panel = page.locator('.language-panel[aria-hidden="false"]');
      await panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      const box = await panel.boundingBox(),
        anchor = await button.boundingBox();
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
      expect(box.x + box.width).toBeLessThanOrEqual(width);
      const [titlebar, nav] = await page.evaluate(() => [
        document.querySelector(".titlebar").getBoundingClientRect().bottom,
        document.querySelector(".app-nav").getBoundingClientRect().top,
      ]);
      // The panel never covers the window controls or the main navigation.
      expect(box.y).toBeGreaterThanOrEqual(titlebar);
      expect(box.y + box.height).toBeLessThanOrEqual(nav);
      // Like a macOS pop-up menu, the panel opens over its button and grows both ways.
      const centre = anchor.y + anchor.height / 2;
      expect(box.y).toBeLessThan(centre);
      expect(box.y + box.height).toBeGreaterThan(centre);
      expect(await geometry()).toEqual(initial);
      if (side === "target") {
        await expect(page.getByRole("option")).toHaveCount(36);
        const list = page.getByRole("listbox");
        await list.hover();
        await page.mouse.wheel(0, 640);
        await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
        expect(await geometry()).toEqual(initial);
        await page.mouse.click(2, 40);
      } else await page.keyboard.press("Escape");
      await expect(button).toBeFocused();
      await expect(page.getByRole("listbox")).toHaveCount(0);
    }
  });
}

test("searching keeps the panel over its button, and a panel opened by typing grows as the search is cleared", async ({
  page,
}) => {
  await openHome(page);
  const button = page.locator(".language-target");
  const panel = page.locator('.language-panel[aria-hidden="false"]');
  const settled = () =>
    panel.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await button.click();
  await settled();
  const opened = await panel.boundingBox();
  const field = await page.getByRole("combobox").boundingBox();
  await page.keyboard.type("indo");
  await expect(page.getByRole("option")).toHaveCount(1);
  expect(await panel.boundingBox()).toEqual(opened);
  expect(await page.getByRole("combobox").boundingBox()).toEqual(field);
  const anchor = await button.boundingBox();
  const centre = anchor.y + anchor.height / 2;
  expect(opened.y).toBeLessThan(centre);
  expect(opened.y + opened.height).toBeGreaterThan(centre);
  await page.keyboard.press("Escape");

  await button.focus();
  await page.keyboard.type("indo");
  await settled();
  const typed = await panel.boundingBox();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Backspace");
  await expect(page.getByRole("option")).toHaveCount(36);
  await expect
    .poll(async () => (await panel.boundingBox()).height)
    .toBeGreaterThanOrEqual(typed.height);
  const grown = await panel.boundingBox();
  expect(grown.y).toBeLessThan(centre);
  expect(grown.y + grown.height).toBeGreaterThan(centre);
});

test("a button near the bottom stays over its panel above the navigation, and reduced motion skips the morph", async ({
  page,
}) => {
  await page.setViewportSize({ width: 560, height: 430 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openHome(page);
  await page.locator(".home-screen").evaluate((el) => (el.style.justifyContent = "flex-end"));
  const button = page.locator(".language-source");
  await button.click();
  const panel = page.locator(".language-panel:popover-open");
  const rect = await panel.boundingBox(),
    anchor = await button.boundingBox();
  const nav = await page.evaluate(
    () => document.querySelector(".app-nav").getBoundingClientRect().top,
  );
  const centre = anchor.y + anchor.height / 2;
  expect(rect.y).toBeLessThan(anchor.y);
  expect(rect.y + rect.height).toBeGreaterThan(centre);
  expect(rect.y + rect.height).toBeLessThanOrEqual(nav);
  // Reduced motion shortens CSS transitions to 0.01ms rather than removing them,
  // so placing the panel can leave a momentary `top` transition. The morph is
  // the scripted animation; only that must be skipped.
  expect(
    await panel.evaluate((el) => el.getAnimations().filter((a) => !(a instanceof CSSTransition))),
  ).toHaveLength(0);
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(button).toBeFocused();
});

for (const theme of ["midnight", "porcelain"]) {
  test(`language controls meet the contrast baseline in ${theme}`, async ({ page }) => {
    await openHome(page, { appearance: { theme, reduceMotion: true } });
    await page.locator(".language-target").click();
    const ratios = await page.evaluate(() => {
      const ctx = document.createElement("canvas").getContext("2d");
      function luminance(...layers) {
        for (const color of layers) {
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
        }
        const rgb = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (byte) => {
          const n = byte / 255;
          return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
        });
        return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
      }
      const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      return [".language-source", ".language-panel:popover-open input"].map((selector) => {
        const style = getComputedStyle(document.querySelector(selector));
        const bg = luminance(style.backgroundColor);
        return {
          border: contrast(bg, luminance(style.backgroundColor, style.borderTopColor)),
          text: contrast(bg, luminance(style.backgroundColor, style.color)),
        };
      });
    });
    for (const { border, text } of ratios) {
      expect(border).toBeGreaterThanOrEqual(3);
      expect(text).toBeGreaterThanOrEqual(4.5);
    }
  });
}

for (const [width, height] of [
  [1000, 700],
  [560, 430],
]) {
  test(`the open animation is a short eased fade that grows out of its button's centre and stays inside ${width} × ${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await openHome(page);
    const frames = await page.locator(".language-target").evaluate(async (button) => {
      button.click();
      const picker = button.parentElement;
      await picker.updateComplete;
      const panel = picker.querySelector("[popover]");
      const [motion] = panel.getAnimations();
      motion.pause();
      const { duration } = motion.effect.getTiming();
      const boxes = [];
      const opacities = [];
      for (let i = 0; i <= 40; i++) {
        motion.currentTime = (duration * i) / 40;
        boxes.push(panel.getBoundingClientRect().toJSON());
        opacities.push(Number(getComputedStyle(panel).opacity));
      }
      motion.finish();
      return { button: button.getBoundingClientRect().toJSON(), boxes, opacities, duration };
    });
    const [first, last] = [frames.boxes[0], frames.boxes.at(-1)];
    const { button } = frames;
    // Short and eased, starting invisible and slightly smaller, never overshooting its final size.
    expect(frames.duration).toBeGreaterThanOrEqual(150);
    expect(frames.duration).toBeLessThanOrEqual(220);
    expect(frames.opacities[0]).toBe(0);
    expect(frames.opacities.at(-1)).toBe(1);
    expect(first.width).toBeLessThan(last.width);
    expect(first.width).toBeGreaterThan(last.width * 0.9);
    for (const rect of frames.boxes) {
      expect(rect.width).toBeLessThanOrEqual(last.width + 0.5);
      expect(rect.height).toBeLessThanOrEqual(last.height + 0.5);
    }
    // The first frame is around the button's centre, not a slide from an edge.
    const centre = [button.x + button.width / 2, button.y + button.height / 2];
    expect(centre[0]).toBeGreaterThanOrEqual(first.left);
    expect(centre[0]).toBeLessThanOrEqual(first.right);
    expect(centre[1]).toBeGreaterThanOrEqual(first.top);
    expect(centre[1]).toBeLessThanOrEqual(first.bottom);
    // It settles larger than the button and grows both above and below it.
    expect(last.height).toBeGreaterThan(button.height);
    expect(last.top).toBeLessThan(button.y);
    expect(last.bottom).toBeGreaterThan(button.y + button.height);
    for (const rect of frames.boxes) {
      expect(rect.top).toBeGreaterThanOrEqual(0);
      expect(rect.left).toBeGreaterThanOrEqual(0);
      expect(rect.right).toBeLessThanOrEqual(width);
      expect(rect.bottom).toBeLessThanOrEqual(height);
    }
  });
}

test("source choice offers a missing reader without starting a download", async ({ page }) => {
  const catalog = structuredClone(subtitleCatalog);
  const pack = catalog.find((l) => l.tag === "ru").readers[0];
  let requests = 0;
  await page.route("**/api/ocr/install-pack", (route) => {
    requests++;
    pack.installed = true;
    return route.fulfill({ json: null });
  });
  const stored = await openHome(page, {}, { catalog, ocrLanguages: [] });
  const pick = async (name) => {
    await page.locator(".language-source").click();
    await page.getByRole("option", { name, exact: true }).click();
  };
  await pick("Russian");
  const dialog = page.getByRole("dialog", { name: "Install a reader for Russian?" });
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText("100%");
  await dialog.getByRole("button", { name: "Not now" }).click();
  await expect.poll(() => stored().sourceLanguage).toBe("ru");
  expect(requests).toBe(0);
  await pick("Japanese");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await pick("Russian");
  await dialog.getByRole("button", { name: /Install reader/ }).click();
  await expect(page.getByRole("button", { name: "Select subtitle area" })).toBeEnabled();
  expect(requests).toBe(1);
  await pick("Japanese");
  await pick("Russian");
  await expect(dialog).toHaveCount(0);
});
