// Photographs the finished canvases on a computer and a phone, and fails when the
// page reports an error or scrolls sideways.
//
//   node scripts/user-flows/look.mjs <directory with a folder for each canvas> <output directory>

import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const [canvas, out] = process.argv.slice(2).map((directory) => path.resolve(directory));
const browser = await chromium.launch({
  channel: process.env.MEOWCAL_BROWSER_CHANNEL || "msedge",
});
const problems = [];

async function look(flow) {
  const address = pathToFileURL(path.join(canvas, flow, "index.html")).href;
  await mkdir(path.join(out, flow), { recursive: true });
  for (const { name, ...device } of [
    { name: "desktop-dark", viewport: { width: 1440, height: 900 }, colorScheme: "dark" },
    { name: "desktop-light", viewport: { width: 1440, height: 900 }, colorScheme: "light" },
    {
      name: "phone",
      viewport: { width: 390, height: 844 },
      colorScheme: "dark",
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    },
  ]) {
    const context = await browser.newContext({ reducedMotion: "reduce", ...device });
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(`${flow}, ${name}: ${error.message}`));
    await page.goto(address);
    const shot = async (view) => {
      await page.waitForLoadState("networkidle");
      await page.waitForTimeout(400);
      await page.screenshot({ path: path.join(out, flow, `${name}-${view}.png`) });
    };
    await shot("start");
    const stages = await page.locator("#stages button").count();
    for (let stage = 1; stage < stages; stage += 1) {
      await page.locator("#stages button").nth(stage).click();
      await shot(`stage-${stage + 1}`);
    }
    await page.locator("#zoom-fit").click();
    await shot("map");
    await page.locator("#stages button").first().click();
    await page.locator(".card .open").nth(1).click();
    await shot("detail");
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Escape");
    if (await page.locator("#show-findings").isVisible()) {
      await page.locator("#show-findings").click();
      await shot("findings");
      await page.locator("#show-findings").click();
      await page.locator("#stages button").first().click();
      await page.locator(".mark").first().click();
      await shot("improvement");
      await page.locator("#show-findings").click();
    }
    await page.locator("#language").click();
    await shot("english");
    const overflow = await page.evaluate(
      () => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth,
    );
    if (overflow > 0)
      problems.push(`${flow}, ${name}: the page scrolls sideways by ${overflow}px.`);
    await context.close();
  }
}

try {
  for (const flow of await readdir(canvas)) await look(flow);
} finally {
  await browser.close();
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
}
