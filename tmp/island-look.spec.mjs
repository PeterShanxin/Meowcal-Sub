import { readFileSync, mkdirSync } from "node:fs";
import { openOverlay, test } from "../frontend-tests/browser/overlay-fixture.mjs";
const uri = (p) => `data:image/webp;base64,${readFileSync(p).toString("base64")}`;
const film = uri(process.env.FILM), bright = uri(process.env.FILM.replace("film", "bright"));
const out = process.env.OUT; mkdirSync(out, { recursive: true });
const tokens = readFileSync("src/styles/sketch-tokens.css", "utf8");
const line = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 108 7' preserveAspectRatio='none'%3E%3Cpath d='M22 4.6C36 2.6 52 2.2 87 3.4c.9 0 .8 1.5-.1 1.5C62 4 44 4.300 22.400 6c-1 0-1.300-1.200-.4-1.400z' transform='translate(-34.6 0) scale(1.63 1)'/%3E%3C/svg%3E")`;
const base = `${tokens}
#translation-island[data-theme="sketch-light"] { --island-bg: #fcf9f3; --island-ring: rgba(58,48,32,.2); --island-shadow: rgba(58,48,32,.38); }
#translation-island[data-theme="sketch-dark"] { --island-bg: #131827; --island-ring: rgba(233,226,211,.2); --island-shadow: rgba(3,5,10,.75); }
`;
const accent = `
#translation-island .language-swap { color: var(--accent); }
#translation-island .language-panel [aria-selected="true"] { color: var(--accent); }
#translation-island .language-panel [data-active] { outline-color: transparent; background: var(--accent-soft); }
#translation-island .language-panel input:focus { outline-color: var(--accent); }
`;
const looks = {
  now: null,
  1: base,
  2: `${base}${accent}
#translation-island .language-trigger, #translation-island .language-trigger:enabled:hover { background: var(--pill); }
#translation-island .language-trigger[aria-expanded="true"] { background: var(--pill-hover); }`,
  3: `${base}${accent}
#translation-island .language-target { position: relative; color: var(--accent); }
#translation-island .language-target .language-name { overflow: visible; }
#translation-island .language-target .language-name::after { content: ""; position: absolute; left: 5px; right: 20px; bottom: 3px; height: 5px; background: var(--accent); mask: ${line} center / 100% 100% no-repeat; }`,
};
test.use({ deviceScaleFactor: 2, viewport: { width: 1000, height: 620 } });
for (const mode of ["light", "dark"]) for (const [name, css] of Object.entries(looks)) test(`${mode} ${name}`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openOverlay(page, { x: 250, y: 400, width: 500, height: 70 }, "zh-CN", true, true);
  await page.addStyleTag({ content: `html{background:url("${film}") center/cover}` });
  await page.evaluate((mode) => window.overlayTest.emit("ui-appearance-changed", { family: "sketch", mode, theme: "midnight", reduceMotion: false }), mode);
  if (css) { await page.addStyleTag({ content: css }); await page.evaluate((mode) => { document.getElementById("translation-island").dataset.theme = `sketch-${mode}`; }, mode); }
  await page.waitForTimeout(2600);
  await page.evaluate(() => window.overlayTest.line(1, 640, "gpu", 1, "末班车还没开。"));
  const both = async (what) => {
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${what}-${mode}-${name}-film.png` });
    const s = await page.addStyleTag({ content: `html{background-image:url("${bright}") !important}` });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${out}/${what}-${mode}-${name}-bright.png` });
    await s.evaluate((e) => e.remove());
  };
  await both("controls");
  console.log(mode, name, JSON.stringify(await page.locator("#translation-island").boundingBox()));
  await page.locator("#island-pair .language-target").click();
  await both("menu");
});
