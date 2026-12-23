import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { TranslatorPool } from "../../engine/translator-pool.js";

const PAIR = { engine: "builtin", source: "en", target: "zh" };
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** An engine whose answers are released by the test. */
function manualEngine() {
  const engine = { created: 0, destroyed: 0, waiting: [] };
  engine.create = async ({ monitor }) => {
    engine.created += 1;
    engine.progress = new EventTarget();
    monitor(engine.progress);
    return {
      translate: (text) =>
        text === "Hello."
          ? (engine.warmUp ?? Promise.resolve(""))
          : new Promise((resolve, reject) => engine.waiting.push({ text, resolve, reject })),
      destroy: () => (engine.destroyed += 1),
    };
  };
  return engine;
}

let engine;
let idle;
let pool;
let replies;
const reply = (message) => replies.push(message);

beforeEach((t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  engine = manualEngine();
  idle = 0;
  replies = [];
  pool = new TranslatorPool({ factories: { builtin: engine }, onIdle: () => (idle += 1) });
});

async function answer(result) {
  engine.waiting.shift().resolve(result);
  await settle();
}

test("skips waiting lines when the subtitle moves on", async () => {
  const session = pool.open(PAIR, reply);
  session.want(["one", "two", "three"]);
  await settle();
  session.want(["nine"]);
  await answer("一");
  assert.equal(engine.waiting[0].text, "nine");
  await answer("九");
  assert.deepEqual(replies, [
    { ready: true },
    { line: "one", translation: "一" },
    { line: "nine", translation: "九" },
  ]);
});

test("keeps the speaker dash out of the text it translates", async () => {
  pool.open(PAIR, reply).want(["- Yes.\n- No."]);
  await settle();
  await answer("是。");
  await answer("不。");
  assert.deepEqual(replies.at(-1), { line: "- Yes.\n- No.", translation: "- 是。\n- 不。" });
});

test("tells every waiting tab about the download", async () => {
  engine.warmUp = new Promise(() => {});
  pool.open(PAIR, reply);
  pool.open(PAIR, reply);
  await settle();
  engine.progress.dispatchEvent(Object.assign(new Event("downloadprogress"), { loaded: 0.5 }));
  assert.deepEqual(replies, [{ loaded: 0.5 }, { loaded: 0.5 }]);
});

test("shares a translator between tabs and frees it once every tab is done", async (t) => {
  const first = pool.open(PAIR, reply);
  const second = pool.open(PAIR, reply);
  await settle();
  first.close();
  t.mock.timers.tick(120_000);
  await settle();
  assert.equal(idle, 0);
  second.close();
  t.mock.timers.tick(120_000);
  await settle();
  assert.deepEqual([engine.created, engine.destroyed, idle], [1, 1, 1]);
});

test("replaces a translator that failed", async () => {
  pool.open(PAIR, reply).want(["one"]);
  await settle();
  // DOMException has a numeric `code`, which must not leak out.
  engine.waiting.shift().reject(new DOMException("crashed", "NetworkError"));
  await settle();
  assert.deepEqual(replies, [{ ready: true }, { error: "engine-failed" }]);
  assert.equal(engine.destroyed, 1);

  pool.open(PAIR, reply).want(["one"]);
  await settle();
  await answer("一");
  assert.deepEqual(replies.at(-1), { line: "one", translation: "一" });
  assert.equal(engine.created, 2);
});

test("frees a translator whose first call fails", async () => {
  engine.warmUp = Promise.reject(Object.assign(new Error("abort"), { code: "engine-failed" }));
  pool.open(PAIR, reply);
  await settle();
  assert.deepEqual(replies, [{ error: "engine-failed" }]);
  assert.equal(engine.destroyed, 1);
});

test("says nothing to a closed tab", async () => {
  const session = pool.open(PAIR, reply);
  session.want(["one"]);
  await settle();
  session.close();
  await answer("一");
  assert.deepEqual(replies, [{ ready: true }]);
});
