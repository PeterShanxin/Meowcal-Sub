// The film that the first-run screens are shown on: the Store screenshots' coast
// with a burned-in Japanese subtitle, so both app languages have one to read.

import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { repositoryRoot } from "./native-app.mjs";

export const DESKTOP = { width: 1280, height: 720 };
export const DESKTOP_SCALE = 1.5;
/** The user's box around the subtitle. */
export const REGION = { x: 300, y: 528, width: 680, height: 60 };
export const LINE = {
  original: "今出れば、まだ最終電車に間に合う。",
  "zh-CN": "现在出发的话，还能赶上末班车。",
  "en-US": "If we leave now, we can still catch the last train.",
};

const films = new Map();

/** A frame of the film, with or without its subtitle. */
export async function film(browser, subtitle = LINE.original) {
  if (!films.has(subtitle)) films.set(subtitle, drawFilm(browser, subtitle));
  return films.get(subtitle);
}

async function drawFilm(browser, subtitle) {
  const coast = await readFile(path.join(repositoryRoot, "docs/assets/store/coast.webp"));
  const page = await browser.newPage({ viewport: DESKTOP, deviceScaleFactor: DESKTOP_SCALE });
  await page.setContent(`<!doctype html><html lang="ja"><style>
    body { margin: 0; background: #090d15; }
    img { width: 1280px; height: 720px; object-fit: cover; display: block; }
    p { position: absolute; top: ${REGION.y + 8}px; width: 100%; margin: 0; text-align: center;
        color: #fff; font: 500 32px/44px "Yu Gothic UI", "Yu Gothic", "Meiryo", sans-serif;
        text-shadow: 0 2px 4px #000, 0 0 12px #000; }
  </style><img alt="" src="data:image/webp;base64,${coast.toString("base64")}"><p>${subtitle}</p>`);
  await page.locator("img").evaluate((image) => image.decode());
  const png = await page.screenshot();
  await page.close();
  return png;
}

/** Puts a transparent overlay picture on the film. */
export async function overFilm(browser, overlay, subtitle) {
  return sharp(await film(browser, subtitle))
    .composite([{ input: overlay }])
    .png()
    .toBuffer();
}
