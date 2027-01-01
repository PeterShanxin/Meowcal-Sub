import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "@playwright/test";
import { readSub1Release, renderPage } from "./render.mjs";

const release = readSub1Release(readFileSync(new URL("../../README.md", import.meta.url), "utf8"));
const css = readFileSync(new URL("../../site/styles.css", import.meta.url), "utf8");

async function sitePage(t) {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({
    javaScriptEnabled: false,
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  await page.route("**/*", (route) => {
    if (route.request().resourceType() === "stylesheet")
      return route.fulfill({ contentType: "text/css", body: css });
    if (route.request().resourceType() !== "document") return route.abort();
    const [, product, locale] = new URL(route.request().url()).pathname.split("/");
    return route.fulfill({ contentType: "text/html", body: renderPage(product, locale, release) });
  });
  return page;
}

test("product pages show the requirements and privacy notes when expanded", async (t) => {
  const page = await sitePage(t);
  const hidden = [];
  for (const locale of ["en", "zh-CN"]) {
    for (const product of ["sub1", "sub2"]) {
      await page.goto(`https://site.test/${product}/${locale}/`);
      for (const id of product === "sub1" ? ["privacy"] : ["requirements", "privacy"]) {
        await page.locator(`#${id} .more > summary`).press("Enter");
        const note = page.locator(`#${id} p.note`);
        if (!(await note.isVisible())) hidden.push(`${product}/${locale}/${id}`);
      }
    }
  }
  assert.deepEqual(hidden, []);
});

test("the Chinese product links do not overlap on a 320px phone", async (t) => {
  const page = await sitePage(t);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto("https://site.test/sub1/zh-CN/");
  const overlap = await page.locator(".site-header").evaluate((header) => {
    // The brand can shrink while its text continues outside the link box.
    const text = header.ownerDocument.createRange();
    text.selectNodeContents(header.querySelector(".brand"));
    const brand = text.getBoundingClientRect();
    const sibling = header.querySelector("nav a").getBoundingClientRect();
    if (brand.bottom <= sibling.top || sibling.bottom <= brand.top) return 0;
    return Math.max(0, brand.right - sibling.left);
  });
  assert.equal(overlap, 0);
});

test("the film of the steps stays whole on a phone and shows the picture made for it", async (t) => {
  const page = await sitePage(t);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto("https://site.test/sub1/en/");
  const steps = await page.locator(".steps li:not(.blank)").evaluateAll((items) =>
    items.map((item) => {
      const box = (part) => part.getBoundingClientRect();
      const [step, film, picture] = [
        item,
        item.querySelector(".strip.down"),
        item.querySelector(".picture"),
      ].map(box);
      return {
        gap: Math.round(Math.abs(step.height - film.height)),
        inside: picture.top >= film.top - 1 && picture.bottom <= film.bottom + 1,
      };
    }),
  );
  assert.deepEqual(steps, Array(3).fill({ gap: 0, inside: true }));
  const source = await page
    .locator(".crop picture source")
    .evaluateAll(
      (sources) => sources.find((item) => globalThis.matchMedia(item.media).matches).srcset,
    );
  assert.match(source, /sub1-selection-phone\.en-dark-512\.webp/);
});

test("expanded feature art never covers the reading column", async (t) => {
  const page = await sitePage(t);
  const overlaps = [];
  for (const width of [320, 390, 960, 961, 1440]) {
    await page.setViewportSize({ width, height: 740 });
    for (const locale of ["en", "zh-CN"]) {
      for (const product of ["sub1", "sub2"]) {
        await page.goto(`https://site.test/${product}/${locale}/`);
        const sections = await page
          .locator(".section-feature:has(.more), .section-needs:has(.more)")
          .all();
        for (const section of sections) {
          const fold = section.locator(".more");
          if (!(await fold.evaluate((element) => element.open))) {
            await fold.locator("summary").first().click();
          }
          const result = await section.evaluate((element) => {
            const summary = element.querySelector(".more > summary");
            summary.scrollIntoView({ block: "center" });
            const art = element.firstElementChild.getBoundingClientRect();
            const copy = element.querySelector(".say").getBoundingClientRect();
            return {
              id: element.id,
              overlap:
                Math.min(art.right, copy.right) - Math.max(art.left, copy.left) > 1 &&
                Math.min(art.bottom, copy.bottom) - Math.max(art.top, copy.top) > 1,
            };
          });
          if (result.overlap) overlaps.push(`${product}/${locale}/${result.id} @ ${width}`);
        }
      }
    }
  }
  assert.deepEqual(overlaps, []);
});
