// Captures the screens of the flows from the real interface, in Chinese and English.
//
//   node scripts/user-flows/capture.mjs [--flow <id>] [--out .local/user-flows/shots]
//     [--app <checkout>] [--pictures <directory>] [--only <id,id>]
//
// Without --flow it captures every flow. Each one gets a folder of its own.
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
import { flowIds, readFlow } from "./flow-files.mjs";
import { openApp, repositoryRoot, startFrontend } from "./native-app.mjs";

const { values } = parseArgs({
  options: {
    flow: { type: "string" },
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
const { version } = JSON.parse(await readFile(path.join(appRoot, "package.json"), "utf8"));
const only = values.only?.split(",");
const flows = await Promise.all(
  (values.flow ? [values.flow] : await flowIds()).map(async (id) => {
    const { nodes } = await readFlow(id);
    const { screens, sketches } = await import(`./screens/${id}.mjs`);
    const wanted = nodes.filter((node) => node.shot && (!only || only.includes(node.id)));
    return { id, screens, sketches, wanted, shots: {}, failures: [] };
  }),
);

async function save(flow, id, language, png) {
  const directory = path.join(out, flow.id, language);
  await mkdir(directory, { recursive: true });
  const { width, height } = await sharp(png).metadata();
  await sharp(png)
    .webp({ quality: 88 })
    .toFile(path.join(directory, `${id}.webp`));
  await sharp(png)
    .resize({ width: THUMBNAIL_WIDTH, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toFile(path.join(directory, `${id}.small.webp`));
  (flow.shots[id] ??= {})[language] = { width, height };
}

/** The product site, built from the captured checkout. */
async function startSite() {
  execFileSync(process.execPath, ["scripts/site/build.mjs"], {
    cwd: appRoot,
    stdio: "ignore",
  });
  const root = path.join(appRoot, ".local/site");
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
const site = flows.some(({ wanted }) => wanted.some((node) => node.shot === "site"))
  ? await startSite()
  : null;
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

async function capture({ screens, sketches }, node, language) {
  const locale = LOCALES[language];
  if (node.shot === "installer") {
    const file = values.pictures && path.join(values.pictures, language, `${node.id}.png`);
    if (!file || !existsSync(file)) return null;
    return readFile(file);
  }
  if (node.shot === "mockup")
    return plainPage({ width: 680, height: 500 }, locale, (page) =>
      page.setContent(mockupHtml(node.id, locale, version, sketches)),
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

const queue = flows.flatMap((flow) =>
  flow.wanted.flatMap((node) => Object.keys(LOCALES).map((language) => ({ flow, node, language }))),
);
async function worker() {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const { flow, node, language } = job;
    const { failures } = flow;
    try {
      const png = await capture(flow, node, language);
      if (png) await save(flow, node.id, language, png);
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
for (const { id, wanted, shots, failures } of flows) {
  await mkdir(path.join(out, id), { recursive: true });
  await writeFile(
    path.join(out, id, "manifest.json"),
    `${JSON.stringify({ flow: id, version, shots, failures }, null, 2)}\n`,
  );
  console.log(`${id}: captured ${Object.keys(shots).length} of ${wanted.length} screens.`);
  if (failures.length) {
    console.error(failures.join("\n"));
    process.exitCode = 1;
  }
}
