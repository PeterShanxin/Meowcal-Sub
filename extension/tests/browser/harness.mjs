import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createHash, generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect, test as base } from "@playwright/test";

const extensionRoot = fileURLToPath(new URL("../..", import.meta.url));
const fixtureRoot = path.join(extensionRoot, "tests/fixtures");
const PACKAGED = ["_locales", "content", "engine", "icons", "offscreen", "popup", "vendor"];
const TYPES = { ".html": "text/html", ".vtt": "text/vtt", ".webm": "video/webm" };

/** Serves fixtures with byte ranges, which seeking needs. */
async function serveFixtures() {
  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url, "http://localhost");
    const file = path.join(fixtureRoot, path.basename(pathname));
    const body = await readFile(file).catch(() => null);
    if (!body) {
      response.writeHead(404).end();
      return;
    }
    const type = TYPES[path.extname(file)];
    const range = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? "");
    if (!range) {
      response.writeHead(200, { "content-type": type, "accept-ranges": "bytes" }).end(body);
      return;
    }
    const start = Number(range[1]);
    const end = range[2] ? Number(range[2]) : body.length - 1;
    response
      .writeHead(206, {
        "content-type": type,
        "content-range": `bytes ${start}-${end}/${body.length}`,
      })
      .end(body.subarray(start, end + 1));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return server;
}

/**
 * Copies the extension with two changes: a fixed key, so its address is known, and host access in
 * place of `activeTab`, because a test cannot click the toolbar button that grants it.
 */
async function packageForTest({ stubTranslator }) {
  const directory = await mkdtemp(path.join(tmpdir(), "meowcal-extension-"));
  for (const name of PACKAGED) {
    await cp(path.join(extensionRoot, name), path.join(directory, name), { recursive: true });
  }
  const { publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const key = publicKey.export({ type: "spki", format: "der" });
  const manifest = JSON.parse(await readFile(path.join(extensionRoot, "manifest.json"), "utf8"));
  manifest.key = key.toString("base64");
  manifest.host_permissions = [
    "http://127.0.0.1/*",
    "https://www.youtube.com/*",
    ...manifest.optional_host_permissions,
  ];
  await writeFile(path.join(directory, "manifest.json"), JSON.stringify(manifest));
  if (stubTranslator) {
    const stub = await readFile(new URL("./translator-stub.js", import.meta.url));
    for (const page of ["offscreen/offscreen", "popup/popup"]) {
      const folder = path.dirname(page);
      await writeFile(path.join(directory, folder, "translator-stub.js"), stub);
      const html = path.join(directory, `${page}.html`);
      const markup = await readFile(html, "utf8");
      await writeFile(
        html,
        markup.replace("<script", '<script src="translator-stub.js"></script><script'),
      );
    }
  }
  const id = createHash("sha256").update(key).digest("hex").slice(0, 32);
  const letters = [...id].map((digit) => String.fromCharCode(97 + Number.parseInt(digit, 16)));
  return { directory, id: letters.join("") };
}

export const test = base.extend({
  stubTranslator: [true, { option: true }],
  extension: async ({ stubTranslator }, use) => {
    const { directory, id } = await packageForTest({ stubTranslator });
    const server = await serveFixtures();
    const executablePath = process.env.MEOWCAL_CHROMIUM || undefined;
    const context = await chromium.launchPersistentContext("", {
      executablePath,
      channel: executablePath ? undefined : "chromium",
      locale: "en-US",
      viewport: { width: 1100, height: 760 },
      args: [
        `--disable-extensions-except=${directory}`,
        `--load-extension=${directory}`,
        // Keeps the browser from opening connections for the stand-in YouTube page.
        ...(stubTranslator
          ? ["--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"]
          : []),
      ],
      chromiumSandbox: false,
    });
    await context.route("https://www.youtube.com/**", async (route) => {
      const name = route.request().url().endsWith(".webm") ? "scene.webm" : "youtube.html";
      await route.fulfill({ path: path.join(fixtureRoot, name) });
    });
    const origin = `http://127.0.0.1:${server.address().port}`;
    await use({ context, id, origin });
    await context.close();
    server.close();
    await rm(directory, { recursive: true, force: true });
  },
  page: async ({ extension }, use) => use(await extension.context.newPage()),
  /** Opens the popup for a page. It runs in a tab here, so it is told which tab it belongs to. */
  openPopup: async ({ extension }, use) => {
    await use(async (page) => {
      const popup = await extension.context.newPage();
      await popup.addInitScript((url) => {
        const query = chrome.tabs.query.bind(chrome.tabs);
        chrome.tabs.query = () => query({ url });
      }, page.url());
      await popup.goto(`chrome-extension://${extension.id}/popup/popup.html`);
      return popup;
    });
  },
});

export const plate = (page) => page.locator("[data-meowcal-sub] .plate");
export const line = (page) => page.locator("[data-meowcal-sub] .line");

export async function seek(page, seconds) {
  await page.evaluate((time) => {
    document.querySelector("video").currentTime = time;
  }, seconds);
}

export async function translate(popup) {
  const closed = popup.waitForEvent("close");
  await popup.getByRole("button", { name: "Translate" }).click();
  await closed;
}

export { expect };
