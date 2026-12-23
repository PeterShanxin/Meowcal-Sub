import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { gzipSync } from "node:zlib";
import { modelFiles } from "../../engine/local-models.js";
import { LocalTranslator } from "../../engine/local-translator.js";

const monitor = () => {};
const EN_ZH = { sourceLanguage: "en", targetLanguage: "zh", monitor };
let stored;
let workerReply;

globalThis.caches = {
  open: async () => ({
    match: async (url) => stored.get(url)?.clone(),
    put: async (url, response) => void stored.set(url, response),
  }),
};
globalThis.ProgressEvent = class extends Event {
  constructor(type, { loaded, total }) {
    super(type);
    Object.assign(this, { loaded, total });
  }
};
globalThis.Worker = class {
  postMessage({ id, texts }) {
    queueMicrotask(() => this.onmessage?.({ data: { id, ...workerReply(texts) } }));
  }
  terminate() {}
};

function storeModel(id) {
  for (const { url } of modelFiles(id)) stored.set(url, new Response(gzipSync("model")));
}

beforeEach(() => {
  stored = new Map();
  workerReply = (texts) => ({ result: texts?.map((text) => `[${text}]`) });
});

test("a tampered download is rejected and not stored", async () => {
  globalThis.fetch = async () => new Response("tampered");
  await assert.rejects(LocalTranslator.create(EN_ZH), { code: "model-integrity-failed" });
  assert.equal(stored.size, 0);
});

test("a failed download is rejected and not stored", async () => {
  globalThis.fetch = async () => new Response("missing", { status: 404 });
  await assert.rejects(LocalTranslator.create(EN_ZH), { code: "model-download-failed" });
  globalThis.fetch = async () => Promise.reject(new TypeError("offline"));
  await assert.rejects(LocalTranslator.create(EN_ZH), { code: "model-download-failed" });
  assert.equal(stored.size, 0);
});

test("progress reaches 1", async () => {
  storeModel("en-zh");
  const loaded = [];
  await LocalTranslator.create({
    ...EN_ZH,
    monitor: (target) =>
      target.addEventListener("downloadprogress", (event) => loaded.push(event.loaded)),
  });
  assert.equal(loaded.at(-1), 1);
});

test("the engine receives single sentences", async () => {
  storeModel("en-zh");
  storeModel("ja-en");
  storeModel("ko-en");
  const cases = [
    ["en", "zh", "Where were you? Mr. Lee waited. I... I left.", 3],
    ["en", "zh", "Be there at 7 a.m. or call me.", 1],
    ["ja", "en", "本当？信じられない。「行くよ。」と言った。", 3],
    ["ko", "en", "어디야? 빨리 와.", 2],
  ];
  for (const [sourceLanguage, targetLanguage, line, sentences] of cases) {
    const translator = await LocalTranslator.create({ sourceLanguage, targetLanguage, monitor });
    const translation = await translator.translate(line);
    assert.equal(translation.split("[").length - 1, sentences, translation);
  }
});

test("Chinese output gets Chinese punctuation, numbers keep theirs", async () => {
  storeModel("en-zh");
  workerReply = (texts) => ({ result: texts?.map(() => "哈洛先生,你要 3,000 元吗? 10:30 见。") });
  const translator = await LocalTranslator.create(EN_ZH);
  assert.equal(await translator.translate("Hi."), "哈洛先生，你要 3,000 元吗？10:30 见。");
});

test("line breaks survive translation", async () => {
  storeModel("en-zh");
  const translator = await LocalTranslator.create(EN_ZH);
  assert.equal(await translator.translate("One. Two.\nThree."), "[One.][Two.]\n[Three.]");
});

test("engine failures and destroy reject with stable codes", async () => {
  storeModel("en-zh");
  const translator = await LocalTranslator.create(EN_ZH);
  workerReply = () => ({ error: "abort" });
  await assert.rejects(translator.translate("Hello."), { code: "engine-failed" });
  const pending = translator.translate("Hello.");
  translator.destroy();
  await assert.rejects(pending, { code: "engine-destroyed" });
  await assert.rejects(translator.translate("Hello."), { code: "engine-destroyed" });
});
