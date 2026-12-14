// Renders docs/assets/hero-animation.html into the animated README heroes:
// docs/assets/hero.gif (English) and docs/assets/hero.zh-CN.gif (Chinese).
// Needs Windows (Segoe UI, Yu Gothic UI, Malgun Gothic, Microsoft YaHei UI),
// Edge or Chrome, and ffmpeg on PATH. Run from the repository root after npm ci.
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const FPS = 20;
const SECONDS = 18;
const source = pathToFileURL(resolve("docs/assets/hero-animation.html")).href;
const targets = [
  { lang: "en", out: "docs/assets/hero.gif" },
  { lang: "zh", out: "docs/assets/hero.zh-CN.gif" },
];

const browser = await chromium.launch({ channel: process.env.MEOWCAL_BROWSER_CHANNEL || "msedge" });
try {
  for (const { lang, out } of targets) {
    const frames = await mkdtemp(join(tmpdir(), "meowcal-hero-"));
    try {
      const page = await browser.newPage({
        viewport: { width: 1040, height: 520 },
        deviceScaleFactor: 1,
      });
      await page.goto(`${source}?lang=${lang}`);
      await page.evaluate(() => globalThis.document.fonts.ready);
      for (let i = 0; i < FPS * SECONDS; i++) {
        await page.evaluate((t) => globalThis.render(t), i / FPS);
        await page.screenshot({ path: join(frames, `f${String(i).padStart(4, "0")}.png`) });
      }
      await page.close();
      execFileSync(
        "ffmpeg",
        [
          "-y",
          "-v",
          "error",
          "-framerate",
          String(FPS),
          "-i",
          join(frames, "f%04d.png"),
          "-filter_complex",
          "split[a][b];[a]palettegen=max_colors=192:stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
          "-loop",
          "0",
          out,
        ],
        { stdio: "inherit" },
      );
      console.log(`wrote ${out}`);
    } finally {
      await rm(frames, { recursive: true, force: true });
    }
  }
} finally {
  await browser.close();
}
