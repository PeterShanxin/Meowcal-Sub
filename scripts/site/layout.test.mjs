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
      if (product === "sub1") await page.locator("#privacy .more > summary").press("Enter");
      for (const id of product === "sub1" ? ["privacy"] : ["requirements", "privacy"]) {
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
