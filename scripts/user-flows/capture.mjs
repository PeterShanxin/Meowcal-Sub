// Captures the screens of a flow from the real interface, in Chinese and English.
//
//   node scripts/user-flows/capture.mjs [--flow first-run] [--out .local/user-flows/shots]
//     [--app <checkout>] [--pictures <directory>] [--only <id,id>]
//
// --app       captures another checkout of the app, to compare two versions.
// --pictures  adds PNG files that another tool took: <zh|en>/<node id>.png.

import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { mockupHtml } from "./mockups.mjs";
import { openApp, repositoryRoot, startFrontend } from "./native-app.mjs";

const { values } = parseArgs({
  options: {
    flow: { type: "string", default: "first-run" },
    out: { type: "string", default: ".local/user-flows/shots" },
    app: { type: "string", default: repositoryRoot },
    pictures: { type: "string" },
    only: { type: "string" },
  },
});
const LOCALES = { zh: "zh-CN", en: "en-US" };
const THUMBNAIL_WIDTH = 680;
const PARALLEL_PAGES = 3;

const appRoot = path.resolve(values.app);
const out = path.resolve(values.out);
const flow = JSON.parse(
  await readFile(path.join(repositoryRoot, "docs/user-flows", `${values.flow}.json`), "utf8"),
);
const { screens } = await import(`./screens/${values.flow}.mjs`);
const { version } = JSON.parse(await readFile(path.join(appRoot, "package.json"), "utf8"));
const only = values.only?.split(",");
const wanted = flow.nodes.filter((node) => node.shot && (!only || only.includes(node.id)));

const shots = {};
const failures = [];

async function save(id, language, png) {
  const directory = path.join(out, language);
  await mkdir(directory, { recursive: true });
  const { width, height } = await sharp(png).metadata();
  await sharp(png)
    .webp({ quality: 88 })
    .toFile(path.join(directory, `${id}.webp`));
  await sharp(png)
    .resize({ width: THUMBNAIL_WIDTH, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(path.join(directory, `${id}.small.webp`));
  (shots[id] ??= {})[language] = { width, height };
}

/** The product site, built from this checkout. */
async function startSite() {
  execFileSync(process.execPath, ["scripts/site/build.mjs"], {
    cwd: repositoryRoot,
    stdio: "ignore",
  });
  const root = path.join(repositoryRoot, ".local/site");
  const types = { ".html": "text/html", ".css": "text/css", ".svg": "image/svg+xml" };
  const server = createServer(async (request, response) => {
    let file = path.join(root, decodeURIComponent(new URL(request.url, "http://site").pathname));
    if (!path.extname(file)) file = path.join(file, "index.html");
    const body = await readFile(file).catch(() => null);
    response.writeHead(body ? 200 : 404, {
      "content-type": types[path.extname(file)] ?? "application/octet-stream",
    });
    response.end(body);
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { origin: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

const frontend = await startFrontend(appRoot);
const site = wanted.some((node) => node.shot === "site") ? await startSite() : null;
const browser = await chromium.launch({
  channel: process.env.MEOWCAL_BROWSER_CHANNEL || "msedge",
});

async function plainPage(size, locale, show) {
  const context = await browser.newContext({ viewport: size, deviceScaleFactor: 2, locale });
  try {
    const page = await context.newPage();
    await show(page);
    return await page.screenshot({ animations: "disabled" });
  } finally {
    await context.close();
  }
}

async function capture(node, language) {
  const locale = LOCALES[language];
  if (node.shot === "installer") {
    const file = values.pictures && path.join(values.pictures, language, `${node.id}.png`);
    if (!file || !existsSync(file)) return null;
    return readFile(file);
  }
  if (node.shot === "mockup")
    return plainPage({ width: 680, height: 500 }, locale, (page) =>
      page.setContent(mockupHtml(node.id, locale, version)),
    );
  if (node.shot === "site")
    return plainPage({ width: 1280, height: 860 }, locale, (page) =>
      page.goto(`${site.origin}${language === "zh" ? "/zh-CN/" : "/"}`, {
        waitUntil: "networkidle",
      }),
    );

  const recipe = screens[node.id];
  if (!recipe) throw new Error("There is no recipe for this screen.");
  const opened = [];
  try {
    return await recipe({
      browser,
      frontend,
      locale,
      open: async (options) => {
        const app = await openApp(browser, frontend, locale, { version, ...options });
        opened.push(app);
        return app;
      },
    });
  } finally {
    await Promise.all(opened.map((app) => app.close()));
  }
}

const queue = wanted.flatMap((node) =>
  Object.keys(LOCALES).map((language) => ({ node, language })),
);
async function worker() {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { node, language } = job;
    try {
      const png = await capture(node, language);
      if (png) await save(node.id, language, png);
      else failures.push(`${node.id} (${language}): no picture was supplied`);
    } catch (error) {
      failures.push(`${node.id} (${language}): ${error?.message ?? error}`);
    }
  }
}

try {
  await Promise.all(Array.from({ length: PARALLEL_PAGES }, worker));
} finally {
  await browser.close();
  site?.close();
  await frontend.close();
}
await mkdir(out, { recursive: true });
await writeFile(
  path.join(out, "manifest.json"),
  `${JSON.stringify({ flow: flow.id, version, shots, failures }, null, 2)}\n`,
);
console.log(`Captured ${Object.keys(shots).length} of ${wanted.length} screens.`);
if (failures.length) {
  console.error(failures.join("\n"));
  process.exitCode = 1;
}
