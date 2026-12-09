import assert from "node:assert/strict";
import test from "node:test";
import { fixture, sendV3, id } from "./test-fixture.mjs";

const bytes = Buffer.from([42, 43, 44]);
const meta = {
  files: [{ name: "synthetic.bin", type: "application/octet-stream", size: bytes.length }],
};
const send = (f, data = bytes) => sendV3(f, meta, [data]);
const row = (f) => f.db.prepare("SELECT * FROM reports WHERE id=?").get(id);
const url = (f) =>
  "https://feedback.test/v1/files/" + JSON.parse(row(f).file_ids)[0] + "/synthetic.bin";
const get = (f, path = url(f)) => f.doFetch(new Request(path));

async function hidden(f, path) {
  const response = await get(f, path);
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.notDeepEqual(Buffer.from(await response.arrayBuffer()), bytes);
}
async function published(f) {
  const response = await get(f);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
}

test("staged file is hidden during creation and published after receipt", async (t) => {
  const f = fixture(t);
  const put = f.env.PUBLIC_FILES.put;
  let entered, release;
  const staged = new Promise((resolve) => {
    entered = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  f.env.PUBLIC_FILES.put = async (...args) => {
    await put(...args);
    entered();
    await gate;
  };
  const pending = send(f);
  await staged;
  try {
    assert.equal(f.issues.length, 0);
    assert.equal(row(f).issue, null);
    await hidden(f);
  } finally {
    release();
    await pending;
  }
  assert.equal(row(f).issue, 1);
  await published(f);
});

test("definitive rejection, changed bytes, and identical retry", async (t) => {
  const f = fixture(t);
  f.service.rejectCreation = true;
  assert.equal((await send(f)).status, 503);
  assert.equal(f.issues.length, 0);
  const stagedUrl = url(f);
  await hidden(f);
  f.service.rejectCreation = false;
  assert.equal((await send(f, Buffer.from([99, 98, 97]))).status, 409);
  await hidden(f);
  assert.deepEqual(await (await send(f)).json(), { issueNumber: 1 });
  assert.equal(url(f), stagedUrl);
  await published(f);
  assert.deepEqual(await (await send(f)).json(), { issueNumber: 1 });
  assert.equal(f.issues.length, 1);
});

test("lost GitHub response stays hidden until authenticated bot receipt recovery", async (t) => {
  const f = fixture(t);
  f.failCreate();
  assert.equal((await send(f)).status, 503);
  assert.equal(f.issues.length, 1);
  assert.equal(row(f).issue, null);
  assert.ok(f.issues[0].body.includes(url(f)));
  await hidden(f);
  assert.equal((await send(f)).status, 503);
  f.db.prepare("UPDATE reports SET attempted=1 WHERE id=?").run(id);
  f.issues[0].user = { login: "someone", type: "User" };
  assert.equal((await send(f)).status, 503);
  await hidden(f);
  delete f.issues[0].user;
  assert.deepEqual(await (await send(f)).json(), { issueNumber: 1 });
  await published(f);
  assert.equal(f.issues.length, 1);
});

test("scheduled recovery publishes only after confirmed lookup", async (t) => {
  const f = fixture(t);
  f.failCreate();
  assert.equal((await send(f)).status, 503);
  await hidden(f);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 86400001);
  await f.sweep();
  assert.equal(row(f).issue, 1);
  await published(f);
  assert.equal(f.issues.length, 1);
});

test("missing, alias, and deleted files are not cacheable", async (t) => {
  const f = fixture(t);
  assert.equal((await send(f)).status, 200);
  await published(f);
  await hidden(f, url(f).replace("synthetic.bin", "alias.bin"));
  await hidden(f, url(f).replace(/files\/[a-f0-9]+/, "files/" + "0".repeat(32)));
  f.service.issueGone = 410;
  f.db.exec("UPDATE reports SET next_check=0");
  await f.sweep();
  await hidden(f);
  assert.equal(f.publicFiles.size, 0);
});

test("persisted deletion decision blocks reads even if R2 deletion fails", async (t) => {
  const f = fixture(t);
  assert.equal((await send(f)).status, 200);
  f.service.issueGone = 410;
  f.env.PUBLIC_FILES.delete = async () => {
    throw new Error("synthetic R2 outage");
  };
  f.db.exec("UPDATE reports SET next_check=0");
  await assert.rejects(f.sweep());
  assert.equal(row(f).public_state, 1);
  assert.equal(f.publicFiles.size, 1);
  await hidden(f);
});

test("orphan rejection expires without ever publishing", async (t) => {
  const f = fixture(t);
  f.service.rejectCreation = true;
  assert.equal((await send(f)).status, 503);
  await hidden(f);
  const now = Date.now();
  t.mock.method(Date, "now", () => now + 86400001);
  await f.sweep();
  assert.equal(f.publicFiles.size, 0);
  await hidden(f);
});
