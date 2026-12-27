import { chromium } from "playwright";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
const [dir, tag] = process.argv.slice(2);
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml" };
const server = createServer(async (q, r) => {
  let p = decodeURIComponent(q.url.split("?")[0]); if (p.endsWith("/")) p += "index.html";
  try { const b = await readFile(path.join(dir, p)); r.writeHead(200, { "content-type": types[path.extname(p)] ?? "application/octet-stream" }); r.end(b); }
  catch { r.writeHead(404); r.end(); }
}).listen(4180);
const browser = await chromium.launch();
for (const [lang, url] of [["zh", "/zh-CN/sub-2/"], ["en", "/sub-2/"]])
  for (const width of [1440, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    await page.goto(`http://127.0.0.1:4180${url}?holiday=2027-06-15`);
    await page.waitForTimeout(1200);
    await page.screenshot({ path: `evidence/out/${tag}-${lang}-${width}.png`, fullPage: true });
  }
await browser.close(); server.close();
