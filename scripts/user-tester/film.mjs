// The film on the screen: a coast with one line of subtitle near the lower edge,
// where a centred app window leaves it free. A film with a `window` plays there.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { repositoryRoot } from "../user-flows/native-app.mjs";
import { SCREEN, SUBTITLE } from "./scenarios.mjs";

const frames = new Map();

/** A frame of `film` with `line` as its subtitle, as a PNG. */
export function frame(browser, line, film) {
  const key = `${film.name} ${film.language} ${line}`;
  if (!frames.has(key)) frames.set(key, draw(browser, line, film));
  return frames.get(key);
}

async function draw(browser, line, { language, line: box = SUBTITLE, window }) {
  const coast = await readFile(path.join(repositoryRoot, "docs/assets/store/coast.webp"));
  const page = await browser.newPage({ viewport: SCREEN });
  try {
    await page.setContent(`<!doctype html><html lang="${language}"><style>
      body { margin: 0; background: ${window ? "#26303d" : "#090d15"}; }
      main { position: absolute; width: 1280px; height: 720px; ${window ? smaller(window) : ""} }
      img { width: 1280px; height: 720px; object-fit: cover; display: block; ${window ? OTHER_SCENE : ""} }
      p { position: absolute; top: ${box.y}px; width: 100%; margin: 0; text-align: center;
          color: #fff; font: 500 ${(box.height * 30) / 44}px/${box.height}px "Segoe UI", sans-serif;
          text-shadow: 0 2px 4px #000, 0 0 12px #000; }
    </style><main><img alt="" src="data:image/webp;base64,${coast.toString("base64")}"><p>${line}</p></main>`);
    await page.locator("img").evaluate((image) => image.decode());
    return await page.screenshot();
  } finally {
    await page.close();
  }
}

const smaller = ({ x, y, width }) =>
  `transform-origin: 0 0; transform: translate(${x}px, ${y}px) scale(${width / SCREEN.width});`;
/** Makes the same picture look like another film. */
const OTHER_SCENE = "transform: scaleX(-1); filter: hue-rotate(150deg) saturate(0.7);";
