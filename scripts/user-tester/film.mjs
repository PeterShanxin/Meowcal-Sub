// The film on the screen: a coast with one line of subtitle near the lower edge,
// where a centred app window leaves it free.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { repositoryRoot } from "../user-flows/native-app.mjs";
import { SCREEN, SUBTITLE } from "./scenarios.mjs";

const frames = new Map();

/** A frame of the film with `line` as its subtitle, as a PNG. */
export function frame(browser, line, language) {
  const key = `${language} ${line}`;
  if (!frames.has(key)) frames.set(key, draw(browser, line, language));
  return frames.get(key);
}

async function draw(browser, line, language) {
  const coast = await readFile(path.join(repositoryRoot, "docs/assets/store/coast.webp"));
  const page = await browser.newPage({ viewport: SCREEN });
  try {
    await page.setContent(`<!doctype html><html lang="${language}"><style>
      body { margin: 0; background: #090d15; }
      img { width: 1280px; height: 720px; object-fit: cover; display: block; }
      p { position: absolute; top: ${SUBTITLE.y}px; width: 100%; margin: 0; text-align: center;
          color: #fff; font: 500 30px/44px "Segoe UI", sans-serif;
          text-shadow: 0 2px 4px #000, 0 0 12px #000; }
    </style><img alt="" src="data:image/webp;base64,${coast.toString("base64")}"><p>${line}</p>`);
    await page.locator("img").evaluate((image) => image.decode());
    return await page.screenshot();
  } finally {
    await page.close();
  }
}
