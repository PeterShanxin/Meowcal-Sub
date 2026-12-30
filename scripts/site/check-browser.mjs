// Check the built static site without JavaScript, including nested guide routes, and
// then the holiday decoration that a script adds.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { once } from "node:events";
import { createStaticServer } from "../serve-frontend.mjs";
import { chromium } from "@playwright/test";
import { CONTENT, PAGE_PATHS, SITE_URL, pagePath } from "./render.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const output = path.join(root, "_site");
const screenshots = path.join(root, "test-results/site");
await mkdir(screenshots, { recursive: true });
const server = createStaticServer({ rootDirectory: output });
server.listen(0, "127.0.0.1");
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}/`;
/** The line at the installer buttons opens its answer, also after a reader folded it. */
async function checkWarningLink(page, where) {
  const answer = page.locator("#windows-warning");
  const question = page.locator("details:has(#windows-warning) > summary");
  await question.click();
  assert.equal(await answer.isVisible(), false, `The answer did not fold: ${where}`);
  await page.locator('.actions a[href="#windows-warning"]').click();
  await answer.waitFor({ state: "visible" });
  const box = await question.boundingBox();
  assert.ok(box.y >= 0 && box.y < 960, `The question is out of view: ${where}`);
}

/** With reduced motion the headline is the plain one and no word is drawn. */
async function checkPlainHeadline(page, locale, where) {
  const { rest, fixed } = CONTENT[locale].sub1.tagline;
  assert.equal(await page.locator(".turning > .rest").textContent(), rest);
  assert.equal(await page.locator(".tagline > .fixed").textContent(), fixed);
  assert.equal(await page.locator(".turning > .rest").evaluate(opacityOf), 1, where);
  assert.equal(await page.locator(".perks > .rest").evaluate(opacityOf), 1, where);
  assert.equal(await page.locator(".words:visible").count(), 0, `A word is drawn: ${where}`);
}

const opacityOf = (element) => Number(globalThis.getComputedStyle(element).opacity);

/** The words that pass on the first screen, by the order in which `rest` (0) and each word show. */
const TURNS = { ".turning": [0, 1, 2, 3, 4, 5, 6, 0], ".perks": [1, 2, 3, 4, 0] };

/** The words pass without moving the page, and the plain line is left at the end. */
async function checkTurningWords(page, turning, where) {
  const states = await page.evaluate((selector) => {
    const { document, getComputedStyle, innerWidth } = globalThis;
    const lines = [...document.querySelectorAll(`${selector} > .rest, ${selector} > .words > i`)];
    const boxes = [".turning", ".tagline > .fixed", ".promise", ".perks"];
    const clocks = document
      .getAnimations()
      .filter(({ timeline }) => timeline === document.timeline);
    for (const animation of clocks) animation.pause();
    const seen = [];
    for (let time = 1000; time <= 14_000; time += 200) {
      for (const animation of clocks) animation.currentTime = time;
      seen.push({
        time,
        boxes: JSON.stringify(
          boxes.map((box) => document.querySelector(box).getBoundingClientRect()),
        ),
        shown: lines.flatMap((line, index) =>
          Number(getComputedStyle(line).opacity) === 1 ? [index] : [],
        ),
        fits: lines.every((line) => {
          const { left, right } = line.getBoundingClientRect();
          return left >= 0 && right <= innerWidth;
        }),
      });
    }
    return seen;
  }, turning);
  for (const { time, boxes, shown, fits } of states) {
    assert.equal(boxes, states[0].boxes, `The words moved the page at ${time} ms: ${where}`);
    assert.ok(shown.length <= 1, `Two lines are drawn at ${time} ms: ${where}`);
    assert.ok(fits, `A word is wider than the page at ${time} ms: ${where}`);
  }
  const order = states.flatMap(({ shown }) => shown);
  assert.deepEqual(
    order.filter((line, index) => line !== order[index - 1]),
    TURNS[turning],
    `The words passed in another order: ${where}`,
  );
}

/** Each theme shows on its days without covering, widening, or breaking the page. */
async function checkHolidays(viewport) {
  const context = await browser.newContext({ viewport });
  for (const [day, theme] of [
    ["2026-12-24", "christmas"],
    ["2027-01-01", "newyear"],
    ["2027-02-06", "lunar"],
    ["2027-06-01", null],
  ]) {
    for (const id of Object.keys(PAGE_PATHS)) {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      const where = `${pagePath(id, "en") || "/"} on ${day} at ${viewport.width}px`;
      await page.goto(`${origin}${pagePath(id, "en")}?holiday=${day}`);
      if (theme) await page.waitForSelector(`[data-holiday="${theme}"]`, { state: "attached" });
      const seen = await page.evaluate(() => {
        const { document, innerWidth, innerHeight } = globalThis;
        const inLayer = (element) => Boolean(element?.closest("[data-holiday]"));
        let covered = 0;
        for (let x = 5; x < innerWidth; x += 20) {
          for (let y = 5; y < innerHeight; y += 20) {
            if (inLayer(document.elementFromPoint(x, y))) covered += 1;
          }
        }
        return {
          theme: document.querySelector("[data-holiday]")?.dataset.holiday ?? null,
          wide: document.documentElement.scrollWidth > innerWidth,
          covered,
        };
      });
      assert.deepEqual({ ...seen, errors }, { theme, wide: false, covered: 0, errors: [] }, where);
      await page.close();
    }
  }
  await context.close();
}

/** Nobody there puts each theme to sleep, and the first sign of somebody wakes it. */
async function checkNap(viewport) {
  const context = await browser.newContext({ viewport });
  const checkDay = async (day) => {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`${origin}?holiday=${day}&nap=1`);
    const sky = page.locator("[data-holiday] .sky");
    // The last flakes fall for about 12 seconds, and the snow under them takes up to 25 to settle.
    await sky.waitFor({ state: "hidden", timeout: 90_000 });
    await page.screenshot({ path: path.join(screenshots, `asleep-${day}-${viewport.width}.png`) });
    await page.keyboard.press("Shift");
    await sky.waitFor({ state: "visible" });
    assert.deepEqual(errors, [], `Asleep on ${day} at ${viewport.width}px`);
  };
  await Promise.all(["2026-12-24", "2026-12-30", "2027-02-06"].map(checkDay));
  await context.close();
}

let browser;
let checked = 0;
try {
  browser = await chromium.launch();
  for (const width of [390, 1440]) {
    const context = await browser.newContext({
      viewport: { width, height: 960 },
      javaScriptEnabled: false,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    for (const locale of Object.keys(CONTENT)) {
      for (const id of Object.keys(PAGE_PATHS)) {
        const relative = pagePath(id, locale);
        const response = await page.goto(origin + relative);
        assert.equal(response.status(), 200);
        assert.equal(await page.locator("h1").count(), 1);
        assert.equal(
          await page.locator('link[rel="canonical"]').getAttribute("href"),
          SITE_URL + relative,
        );
        assert.equal(await page.locator("html").getAttribute("lang"), locale);
        assert.equal(
          await page.evaluate(
            () => globalThis.document.documentElement.scrollWidth > globalThis.innerWidth,
          ),
          false,
          `Horizontal overflow: ${relative} at ${width}px`,
        );
        assert.equal(
          await page
            .locator("img")
            .evaluateAll((images) =>
              images.every((image) => image.complete && image.naturalWidth > 0),
            ),
          true,
          `Missing image: ${relative}`,
        );
        await page.evaluate(() => globalThis.scrollTo(0, 0));
        await page.screenshot({
          path: path.join(screenshots, `${id}-${locale}-${width}.png`),
          fullPage: true,
        });
        if (id === "sub1") {
          await checkPlainHeadline(page, locale, `${relative} at ${width}px`);
          await checkWarningLink(page, `${relative} at ${width}px`);
        }
        const other = locale === "en" ? "zh-CN" : "en";
        await page.locator("a.language").click();
        assert.equal(await page.locator("html").getAttribute("lang"), other);
        assert.equal(
          await page.locator('link[rel="canonical"]').getAttribute("href"),
          SITE_URL + pagePath(id, other),
        );
        checked += 1;
      }
    }
    await context.close();
    const moving = await browser.newContext({
      viewport: { width, height: 960 },
      javaScriptEnabled: false,
      reducedMotion: "no-preference",
    });
    for (const locale of Object.keys(CONTENT)) {
      const relative = pagePath("sub1", locale);
      for (const turning of Object.keys(TURNS)) {
        const motionPage = await moving.newPage();
        await motionPage.goto(origin + relative);
        await checkTurningWords(motionPage, turning, `${turning} of ${relative} at ${width}px`);
      }
    }
    await moving.close();
    await checkHolidays({ width, height: 960 });
    await checkNap({ width, height: 960 });
  }
} finally {
  await browser?.close();
  await new Promise((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
}
console.log(
  `Checked ${checked} static page/viewport combinations; screenshots: test-results/site.`,
);
