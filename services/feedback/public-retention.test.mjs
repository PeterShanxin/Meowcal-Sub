import assert from "node:assert/strict";
import test from "node:test";
import { fixture, sendV3, id } from "./test-fixture.mjs";

const DAY = 86400000;
const RETRY = 5 * 60000;
const binary = { name: "example.bin", type: "application/octet-stream", size: 1 };
const bytes = Buffer.from([42]);
const archive = Buffer.from("age-encryption.org/v1\n" + "fixture".repeat(20));

function report(f, encrypted = false) {
  return sendV3(
    f,
    { files: [binary, binary], encrypted: Number(encrypted) },
    encrypted ? [bytes, bytes, archive] : [bytes, bytes],
  );
}

function clock(t) {
  const start = Date.now();
  let now = start;
  t.mock.method(Date, "now", () => now);
  return {
    start,
    at: (elapsed) => {
      now = start + elapsed;
    },
  };
}

test("public-only files follow verified closures and reopenings, including GitHub outage", async (t) => {
  const f = fixture(t);
  const time = clock(t);
  assert.equal((await report(f)).status, 200);
  f.event("ClosedEvent", time.start);
  await f.sweep();
  f.event("ReopenedEvent", time.start + 29 * DAY);
  f.event("ClosedEvent", time.start + 31 * DAY);
  time.at(61 * DAY - 1);
  await f.sweep();
  assert.equal(f.publicFiles.size, 2);
  time.at(61 * DAY);
  f.service.githubOnline = false;
  await assert.rejects(f.sweep());
  assert.equal(f.publicFiles.size, 2);
  f.service.githubOnline = true;
  time.at(61 * DAY + RETRY);
  await f.sweep();
  assert.equal(f.publicFiles.size, 0);
  assert.equal((await report(f)).status, 200);
  assert.equal(f.publicFiles.size, 0);
});

test("a deleted issue clears its archive and public files at once; a moved one is kept", async (t) => {
  const f = fixture(t);
  assert.equal((await report(f, true)).status, 200);
  f.service.issueGone = 301;
  f.db.exec("UPDATE reports SET next_check=0");
  await assert.rejects(f.sweep());
  assert.equal(f.publicFiles.size, 2);
  assert.equal(f.stored.size, 1);
  f.service.issueGone = 410;
  f.db.exec("UPDATE reports SET next_check=0");
  await f.sweep();
  assert.equal(f.publicFiles.size, 0);
  assert.equal(f.stored.size, 0);
  assert.equal((await f.read()).status, 404);
});

for (const failure of ["never attempted", "definitively rejected"]) {
  test("one-day orphan expiry preserves private ciphertext until day 30: " + failure, async (t) => {
    const f = fixture(t);
    const time = clock(t);
    const put = f.env.PUBLIC_FILES.put;
    if (failure === "never attempted") {
      let writes = 0;
      f.env.PUBLIC_FILES.put = async (...args) => {
        if (++writes === 2) throw new Error("upload interrupted");
        return put(...args);
      };
    } else f.service.rejectCreation = true;
    assert.equal((await report(f, true)).status, 503);
    const count = f.publicFiles.size;
    assert.ok(count > 0);
    time.at(DAY - 1);
    await f.sweep();
    assert.equal(f.publicFiles.size, count);
    time.at(DAY);
    await f.sweep();
    assert.equal(f.publicFiles.size, 0);
    assert.equal(f.stored.size, 1);
    assert.equal((await report(f, true)).status, 410);
    assert.equal(f.publicFiles.size, 0);
    time.at(30 * DAY - 1);
    await f.sweep();
    assert.equal(f.stored.size, 1);
    time.at(30 * DAY);
    await f.sweep();
    assert.equal(f.stored.size, 0);
  });
}

test("uncertain creation at one day preserves files, retries daily, then links the found issue", async (t) => {
  const f = fixture(t);
  const time = clock(t);
  f.failCreate();
  assert.equal((await report(f)).status, 503);
  const issue = f.issues.pop();
  time.at(DAY);
  f.service.githubOnline = false;
  await assert.rejects(f.sweep());
  assert.equal(f.publicFiles.size, 2);
  f.service.githubOnline = true;
  time.at(DAY + RETRY);
  await f.sweep();
  assert.equal(f.publicFiles.size, 2);
  f.issues.push(issue);
  const linked = () => f.db.prepare("SELECT issue FROM reports WHERE id=?").get(id).issue;
  time.at(2 * DAY + RETRY - 1);
  assert.equal((await report(f)).status, 503);
  await f.sweep();
  assert.equal(linked(), null);
  time.at(2 * DAY + RETRY);
  await f.sweep();
  assert.equal(linked(), 1);
  assert.equal(f.publicFiles.size, 2);
  f.event("ClosedEvent", time.start + 3 * DAY);
  time.at(33 * DAY);
  await f.sweep();
  assert.equal(f.publicFiles.size, 0);
});

test("partial public deletion retries without GitHub and does not delay archive expiry", async (t) => {
  const f = fixture(t);
  const time = clock(t);
  assert.equal((await report(f, true)).status, 200);
  f.event("ClosedEvent", time.start);
  time.at(30 * DAY);
  const remove = f.env.PUBLIC_FILES.delete;
  f.env.PUBLIC_FILES.delete = async (keys) => {
    await remove(keys.slice(0, 1));
    throw new Error("delete interrupted");
  };
  await assert.rejects(f.sweep());
  assert.equal(f.publicFiles.size, 1);
  assert.equal(f.stored.size, 0);
  assert.equal((await f.read()).status, 404);
  f.env.PUBLIC_FILES.delete = remove;
  f.service.githubOnline = false;
  time.at(30 * DAY + RETRY);
  await f.sweep();
  assert.equal(f.publicFiles.size, 0);
});

test("migration schedules earlier public-only receipts and honors verified archive expiry", async (t) => {
  const time = clock(t);
  const f = fixture(t, (db) => {
    db.exec(`CREATE TABLE reports(id TEXT PRIMARY KEY,type TEXT,version TEXT,created INTEGER,
      attempted INTEGER,issue INTEGER UNIQUE, archive_state INTEGER,has_archive INTEGER,
      file_ids TEXT,next_check INTEGER)`);
    const insert = db.prepare(
      "INSERT INTO reports VALUES(?, 'other','0.12.2', ?, ?, ?, 2, ?, ?, ?)",
    );
    for (const [number, hadArchive] of [
      [1, 0],
      [2, 1],
    ]) {
      insert.run(
        "prior-" + number,
        time.start - 60 * DAY,
        time.start - 60 * DAY,
        number,
        hadArchive,
        JSON.stringify(["file-" + number]),
        time.start + 30 * DAY,
      );
    }
  });
  f.publicFiles.set("file-1", {});
  f.publicFiles.set("file-2", {});
  await f.sweep();
  assert.deepEqual([...f.publicFiles.keys()], ["file-1"]);
  assert.deepEqual(
    f.queries.map((q) => q.issue),
    [1],
  );
  f.event("ClosedEvent", time.start);
  f.event("ReopenedEvent", time.start + 31 * DAY);
  time.at(32 * DAY);
  await f.sweep();
  assert.equal(f.publicFiles.size, 0);
});

test("retry at the orphan deadline cannot recreate public files before the scheduled pass", async (t) => {
  const f = fixture(t);
  const time = clock(t);
  f.service.rejectCreation = true;
  assert.equal((await report(f, true)).status, 503);
  f.service.rejectCreation = false;
  time.at(DAY);
  assert.equal((await report(f, true)).status, 410);
  assert.equal(f.publicFiles.size, 0);
  assert.equal(f.stored.size, 1);
  assert.equal(f.issues.length, 0);
});
