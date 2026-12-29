// Measures how long after a subtitle appears its translation does. Run with MEOWCAL_MEASURE=1.
// MEOWCAL_STAND_IN_BACKEND=gpu gives the reader four threads instead of two, as beside a GPU.
// Reading is Core's own. The translation is a stand-in that answers at once, so its time is absent.
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { cpus, tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { expect, line, seek, test, translate } from "./harness.mjs";
import { realCore } from "./native-host.mjs";

test.skip(!process.env.MEOWCAL_MEASURE || !realCore, "A measurement, not a check.");

const ROUNDS = 5;
const CUES = [1, 6, 11, 16, 21, 26, 31];
const AREA = { left: 0.04, top: 0.66, width: 0.92, height: 0.32 };

function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (share) => Math.round(sorted[Math.ceil(share * sorted.length) - 1]);
  return { count: sorted.length, p50: at(0.5), p95: at(0.95), max: at(1) };
}

/** Milliseconds from the first video frame with each subtitle to its translation on screen. */
const playOnce = (page) =>
  page.evaluate(async (cues) => {
    const video = document.querySelector("video");
    const delays = [];
    let waiting = null;
    const watchFrames = (now, { mediaTime, expectedDisplayTime }) => {
      const index = cues.findLastIndex((start) => mediaTime >= start - 0.001);
      if (index >= 0 && waiting?.index !== index) waiting = { index, since: expectedDisplayTime };
      video.requestVideoFrameCallback(watchFrames);
    };
    video.requestVideoFrameCallback(watchFrames);
    let before = "";
    await video.play();
    await new Promise((resolve) => {
      const watchPlate = (now) => {
        const host = document.querySelector("[data-meowcal-sub]");
        const text = host.shadowRoot.querySelector(".plate").innerText;
        if (text && text !== before && waiting) delays.push(now - waiting.since);
        before = text;
        if (video.currentTime > 34) resolve();
        else requestAnimationFrame(watchPlate);
      };
      requestAnimationFrame(watchPlate);
    });
    video.pause();
    return delays;
  }, CUES);

const takePicture = (page) =>
  page.evaluate((area) => {
    const video = document.querySelector("video");
    const width = Math.round(video.videoWidth * area.width);
    const height = Math.round(video.videoHeight * area.height);
    const context = new OffscreenCanvas(width, height).getContext("2d");
    const from = [video.videoWidth * area.left, video.videoHeight * area.top, width, height];
    context.drawImage(video, ...from, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    return { width, height, pixels: new Uint8Array(data.buffer).toBase64() };
  }, AREA);

/** The same pictures, given to Core with nothing in between. */
async function readDirectly(pictures) {
  const storageRoot = await mkdtemp(path.join(tmpdir(), "meowcal-direct-"));
  const core = spawn(realCore, { stdio: ["pipe", "pipe", "ignore"] });
  const answers = createInterface({ input: core.stdout })[Symbol.asyncIterator]();
  let id = 0;
  const ask = async (method, params, body = Buffer.alloc(0)) => {
    id += 1;
    const size = body.length ? { payloadBytes: body.length } : {};
    core.stdin.write(`${JSON.stringify({ id, api: 1, method, params, ...size })}\n`);
    core.stdin.write(body);
    const answer = JSON.parse((await answers.next()).value);
    if (answer.error) throw new Error(answer.error.code);
  };
  const maxThreads = process.env.MEOWCAL_STAND_IN_BACKEND === "gpu" ? 4 : 2;
  const reader = { engine: "ppOcrV6", maxThreads };
  const { version: expectedVersion } = JSON.parse(execFileSync(realCore, ["--version-json"]));
  await ask("hello", { client: "sub1", profile: "development", expectedVersion, storageRoot });
  await ask("ocrInitialize", reader);
  const times = [];
  for (let round = 0; round <= ROUNDS; round += 1) {
    for (const { width, height, pixels } of pictures) {
      const body = Buffer.from(pixels, "base64");
      const params = { width, height, stride: width * 4, timeoutMs: 5000, ...reader };
      const started = performance.now();
      await ask("ocrRecognizeBgra", params, body);
      if (round) times.push(performance.now() - started);
    }
  }
  core.stdin.end();
  await rm(storageRoot, { recursive: true, force: true });
  return times;
}

test("measures the time from subtitle to translation", async ({ page, extension, openPopup }) => {
  test.setTimeout(400_000);
  await page.goto(`${extension.origin}/player.html?burned`);
  await page.waitForFunction(() => document.querySelector("video").readyState >= 2);
  const pictures = [];
  for (const start of CUES) {
    await seek(page, start + 1);
    await page.waitForFunction(() => !document.querySelector("video").seeking);
    pictures.push(await takePicture(page));
  }
  const direct = await readDirectly(pictures);

  await seek(page, 0);
  const popup = await openPopup(page);
  await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
  await translate(popup);
  await expect(line(page)).toBeHidden();
  const delays = [];
  for (let round = 0; round < ROUNDS; round += 1) {
    await seek(page, 0);
    delays.push(...(await playOnce(page)));
  }

  const entries = (await readFile(extension.timings, "utf8")).trim().split("\n").map(JSON.parse);
  const reads = entries.filter(({ read }) => read);
  const steps = {
    "subtitle to translation on screen": delays,
    "browser to program": reads.map(({ taken, received }) => received - taken),
    decode: reads.map(({ received, decoded }) => decoded - received),
    "Core reads the picture": reads.map(({ decoded, read }) => read - decoded),
    "Core reads the same pictures directly": direct,
  };
  const { width, height } = pictures[0];
  console.log(`${width} × ${height}, ${cpus().length} × ${cpus()[0].model}`);
  console.table(Object.fromEntries(Object.entries(steps).map(([k, v]) => [k, summary(v)])));
  expect(delays.length).toBeGreaterThan(0);
});
