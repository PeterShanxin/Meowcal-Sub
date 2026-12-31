import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fixture } from "./test-fixture.mjs";
import { DAILY_KEYS, DAILY_SUMMARIES, retentionCutoff } from "./usage.mjs";
import { LATENCY_BUCKETS, MAX_ROWS, SCHEMA_VERSION, parseUsage } from "./usage-schema.mjs";

const row = (over = {}) => ({
  version: "0.16.0",
  arch: "arm64",
  source: "ja",
  target: "en",
  profile: "automatic",
  reader: "ppocr-v6",
  routing: "default",
  backend: "npu",
  fallback: "none",
  latency: [1, 2, 0, 0, 0, 0, 0],
  ...over,
});
const summary = (sessions = [row()], over = {}) => ({
  schema: 1,
  summary: randomUUID(),
  sessions,
  ...over,
});
const DAY0 = Date.UTC(2026, 11, 12, 10);
const DAY = 86400000;

function send(f, body, { headers, raw, version = 1 } = {}) {
  const bytes = Buffer.from(raw ?? JSON.stringify(body));
  return f.doFetch(
    new Request("https://feedback.test/v" + version + "/usage", {
      method: "POST",
      body: bytes,
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(bytes.length),
        ...headers,
      },
    }),
  );
}
const exportMonth = (f, month, token = f.env.USAGE_EXPORT_TOKEN) =>
  f.doFetch(
    new Request("https://feedback.test/v1/usage/export/" + month, {
      headers: token ? { Authorization: "Bearer " + token } : {},
    }),
  );
const at = (f, time) => {
  f.usage.now = () => time;
};

test("the desktop client's schema fixture is accepted by the receiver", async (t) => {
  const f = fixture(t);
  const raw = readFileSync(new URL("./usage-example.v1.json", import.meta.url), "utf8");
  assert.equal((await send(f, null, { raw })).status, 200);
});

test("published usage schemas retain their exact wire contracts", () => {
  for (const version of [1, 2, 3]) {
    const raw = readFileSync(new URL(`./usage-example.v${version}.json`, import.meta.url), "utf8");
    const body = JSON.parse(raw);
    const expected =
      version === 3
        ? ["installation", "rows", "schema", "summary"]
        : ["rows", "schema", "summary"];
    assert.deepEqual(Object.keys(parseUsage(raw)).sort(), expected);
    for (const key of Object.keys(body)) {
      const missing = { ...body };
      delete missing[key];
      assert.equal(parseUsage(JSON.stringify(missing)), null, `${version} missing ${key}`);
    }
    for (const extra of ["appearance", "unexpected"]) {
      assert.equal(parseUsage(JSON.stringify({ ...body, [extra]: "synthetic" })), null);
    }
    if (version === 3) {
      assert.equal(
        parseUsage(
          JSON.stringify({ ...body, installation: { ...body.installation, extra: "synthetic" } }),
        ),
        null,
      );
    }
    // A future version must have its own defined wire contract before it is accepted.
    assert.equal(parseUsage(JSON.stringify({ ...body, schema: SCHEMA_VERSION + 1 })), null);
  }
  const current = readFileSync(
    new URL(`./usage-example.v${SCHEMA_VERSION}.json`, import.meta.url),
    "utf8",
  );
  assert.equal(parseUsage(current).schema, SCHEMA_VERSION);
});

test("usage adds counts to the acceptance day and merges summaries of unequal size", async (t) => {
  const f = fixture(t);
  at(f, DAY0);
  const other = row({
    reader: "windows-ocr",
    fallback: "reader-start-failed",
    latency: [0, 0, 0, 0, 0, 0, 4],
  });
  assert.equal((await send(f, summary([row(), other]))).status, 200);
  assert.equal((await send(f, summary([row({ latency: [0, 0, 5, 0, 0, 0, 0] })]))).status, 200);
  at(f, DAY0 + DAY);
  assert.equal((await send(f, summary([row()]))).status, 200);
  const { days, schema } = await (await exportMonth(f, "2026-12")).json();
  assert.equal(schema, 1);
  assert.deepEqual(
    days.map((d) => [d.day, d.summaries, d.sessions.length]),
    [
      ["2026-12-12", 2, 2],
      ["2026-12-13", 1, 1],
    ],
  );
  const merged = days[0].sessions.find((s) => s.reader === "ppocr-v6");
  assert.deepEqual(merged.latency, [1, 2, 5, 0, 0, 0, 0]);
  assert.deepEqual(days[0].sessions.find((s) => s.reader === "windows-ocr").latency, other.latency);
  assert.equal((await (await exportMonth(f, "2026-11")).json()).days.length, 0);
});

test("usage rejects invalid payloads without storing anything", async (t) => {
  const f = fixture(t);
  at(f, DAY0);
  const bad = {
    "unknown field": summary([row()], { extra: 1 }),
    "unknown row field": summary([row({ window: "title" })]),
    "missing row field": summary([{ ...row(), fallback: undefined }]),
    "schema version": summary([row()], { schema: 2 }),
    "summary id": summary([row()], { summary: "installation-1" }),
    "no sessions": summary([]),
    "too many rows": summary(
      Array.from({ length: MAX_ROWS + 1 }, (_, i) => row({ version: `0.1.${i}` })),
    ),
    "enum value": summary([row({ arch: "riscv" })]),
    "profile value": summary([row({ profile: "Automatic" })]),
    "language tag": summary([row({ source: "ja_JP" })]),
    "free text": summary([row({ reader: "subtitle text here" })]),
    "long token": summary([row({ fallback: "a".repeat(41) })]),
    "version shape": summary([row({ version: "0.16.0-beta" })]),
    "bucket count": summary([row({ latency: [1, 2, 0, 0, 0, 0] })]),
    "bucket count long": summary([row({ latency: Array(LATENCY_BUCKETS + 1).fill(1) })]),
    "negative count": summary([row({ latency: [-1, 2, 0, 0, 0, 0, 0] })]),
    "fraction count": summary([row({ latency: [1.5, 0, 0, 0, 0, 0, 0] })]),
    "string count": summary([row({ latency: ["1", 0, 0, 0, 0, 0, 0] })]),
    "huge count": summary([row({ latency: [10_001, 0, 0, 0, 0, 0, 0] })]),
    "empty row": summary([row({ latency: [0, 0, 0, 0, 0, 0, 0] })]),
    "huge summary": summary(
      Array.from({ length: 11 }, (_, i) =>
        row({ version: `0.1.${i}`, latency: [10_000, 0, 0, 0, 0, 0, 0] }),
      ),
    ),
    array: [],
  };
  for (const [name, body] of Object.entries(bad)) {
    const response = await send(f, body);
    assert.equal(response.status, 400, name);
    assert.deepEqual(await response.json(), { error: "USAGE_INVALID" }, name);
  }
  assert.equal((await send(f, null, { raw: "" })).status, 413);
  for (const raw of ["{{", "null", '{"schema":1', "\uFFFD"])
    assert.equal((await send(f, null, { raw })).status, 400, raw);
  assert.equal(
    (await send(f, summary(), { headers: { "Content-Type": "text/plain" } })).status,
    415,
  );
  assert.equal((await send(f, summary(), { headers: { "Content-Length": "70000" } })).status, 413);
  assert.equal((await send(f, summary(), { headers: { "Content-Length": "10" } })).status, 400);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM usage_counters").get().n, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM usage_seen").get().n, 0);
});

test("usage counts a retried summary once and accepts it again after the retry window", async (t) => {
  const f = fixture(t);
  at(f, DAY0);
  const body = summary();
  assert.equal((await send(f, body)).status, 200);
  // The first response was lost; the client retries two days later.
  at(f, DAY0 + 2 * DAY);
  const retry = await send(f, body);
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), { accepted: true });
  const sessions = (await (await exportMonth(f, "2026-12")).json()).days.map((d) => d.sessions);
  assert.equal(sessions.length, 1);
  assert.deepEqual(sessions[0][0].latency, [1, 2, 0, 0, 0, 0, 0]);
  at(f, DAY0 + 9 * DAY);
  await send(f, body);
  assert.equal((await (await exportMonth(f, "2026-12")).json()).days.length, 2);
});

test("usage applies its own rate limit and stores no payload or address", async (t) => {
  const f = fixture(t);
  at(f, DAY0);
  const keys = [];
  f.env.USAGE_LIMIT.limit = async ({ key }) => {
    keys.push(key);
    return { success: keys.length < 2 };
  };
  const ip = "203.0.113.77";
  const headers = { "CF-Connecting-IP": ip };
  assert.equal((await send(f, summary(), { headers })).status, 200);
  assert.equal((await send(f, summary(), { headers })).status, 429);
  assert.deepEqual(keys, [ip, ip]);
  assert.equal(f.db.prepare("SELECT SUM(summaries) AS n FROM usage_days").get().n, 1);
  const tables = f.db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'usage_%'")
    .all();
  const stored = JSON.stringify(
    tables.flatMap(({ name }) => f.db.prepare(`SELECT * FROM ${name}`).all()),
  );
  assert.ok(!stored.includes(ip));
  const columns = f.db
    .prepare("PRAGMA table_info(usage_seen)")
    .all()
    .map((c) => c.name);
  assert.deepEqual(columns, ["id", "day"]);
  // The intake limiter is separate from the usage limiter.
  f.env.INTAKE_LIMIT.limit = async () => assert.fail("usage must not use the report limiter");
  f.env.USAGE_LIMIT.limit = async () => ({ success: true });
  assert.equal((await send(f, summary())).status, 200);
});

test("usage bounds daily summaries and distinct keys, and rolls back a rejected summary", async (t) => {
  const f = fixture(t);
  at(f, DAY0);
  let n = 0;
  const distinct = () => Array.from({ length: MAX_ROWS }, () => row({ reader: "reader-" + n++ }));
  for (let i = 0; i < Math.floor(DAILY_KEYS / MAX_ROWS); i++)
    assert.equal((await send(f, summary(distinct()))).status, 200);
  const before = f.db.prepare("SELECT COUNT(*) AS n FROM usage_counters").get().n;
  assert.equal((await send(f, summary(distinct()))).status, 429);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM usage_counters").get().n, before);
  // Known keys still count after distinct keys are exhausted.
  assert.equal((await send(f, summary([row({ reader: "reader-0" })]))).status, 200);
  f.db.prepare("UPDATE usage_days SET summaries=?").run(DAILY_SUMMARIES);
  assert.equal((await send(f, summary([row({ reader: "reader-0" })]))).status, 429);
  at(f, DAY0 + DAY);
  assert.equal((await send(f, summary())).status, 200);
});

test("usage keeps counters for 13 months and prunes them on schedule", async (t) => {
  const f = fixture(t);
  at(f, Date.UTC(2025, 10, 12, 8));
  assert.equal((await send(f, summary())).status, 200);
  at(f, Date.UTC(2025, 10, 13, 8));
  assert.equal((await send(f, summary())).status, 200);
  assert.equal(retentionCutoff(Date.UTC(2026, 11, 12)), "2025-11-12");
  assert.equal(retentionCutoff(Date.UTC(2026, 2, 31)), "2025-02-28");
  at(f, Date.UTC(2026, 11, 12, 23));
  assert.equal((await (await exportMonth(f, "2025-11")).json()).days.length, 2);
  at(f, Date.UTC(2026, 11, 13, 1));
  assert.deepEqual(
    (await (await exportMonth(f, "2025-11")).json()).days.map((d) => d.day),
    ["2025-11-13"],
  );
  at(f, Date.UTC(2026, 11, 14, 1));
  await f.sweep();
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM usage_counters").get().n, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM usage_days").get().n, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM usage_seen").get().n, 0);
});

test("usage export needs its own bearer credential and a month path", async (t) => {
  const f = fixture(t);
  at(f, DAY0);
  await send(f, summary());
  for (const token of [null, "wrong", f.env.ARCHIVE_READ_TOKEN, f.env.USAGE_EXPORT_TOKEN + "x"])
    assert.equal((await exportMonth(f, "2026-12", token)).status, 404, String(token));
  assert.equal((await exportMonth(f, "2026-12")).status, 200);
  for (const month of ["2026-13", "2026-12-12", "202612", "all"])
    assert.equal((await exportMonth(f, month)).status, 404, month);
  f.env.USAGE_EXPORT_TOKEN = "short";
  assert.equal((await exportMonth(f, "2026-12", "short")).status, 404);
  const post = await f.doFetch(
    new Request("https://feedback.test/v1/usage/export/2026-12", {
      method: "POST",
      headers: { Authorization: "Bearer " + "u".repeat(48) },
    }),
  );
  assert.equal(post.status, 404);
  const archive = await f.doFetch(
    new Request("https://feedback.test/v1/issues/1/archive", {
      headers: { Authorization: "Bearer " + "u".repeat(48) },
    }),
  );
  assert.equal(archive.status, 404);
});

test("the dashboard credential only exports and is revoked on its own", async (t) => {
  const f = fixture(t);
  at(f, DAY0);
  await send(f, summary());
  const token = randomBytes(32).toString("hex");
  const digest = createHash("sha256").update(token).digest("hex");
  assert.equal((await exportMonth(f, "2026-12", token)).status, 404, "not configured");
  f.env.USAGE_DASHBOARD_TOKEN_SHA256 = digest;
  assert.equal((await exportMonth(f, "2026-12", token)).status, 200);
  assert.equal((await exportV2(f, token)).status, 200);
  assert.equal((await exportMonth(f, "2026-12")).status, 200, "existing credential");
  const noScheme = new Request("https://feedback.test/v2/usage/export/2026-12", {
    headers: { Authorization: token },
  });
  assert.equal((await f.doFetch(noScheme)).status, 404, "no Bearer scheme");
  for (const wrong of [null, digest, token.slice(1), token + "0", randomBytes(32).toString("hex")])
    assert.equal((await exportMonth(f, "2026-12", wrong)).status, 404, String(wrong));
  const headers = { Authorization: "Bearer " + token };
  for (const [path, method] of [
    ["/v2/usage/export/2026-12", "POST"],
    ["/v1/issues/1/archive", "GET"],
  ]) {
    const request = new Request("https://feedback.test" + path, { method, headers });
    assert.equal((await f.doFetch(request)).status, 404, path);
  }
  const short = "dashboard";
  f.env.USAGE_DASHBOARD_TOKEN_SHA256 = createHash("sha256").update(short).digest("hex");
  assert.equal((await exportMonth(f, "2026-12", short)).status, 404, "weak credential");
  delete f.env.USAGE_DASHBOARD_TOKEN_SHA256;
  assert.equal((await exportMonth(f, "2026-12", token)).status, 404, "revoked");
  assert.equal((await exportMonth(f, "2026-12")).status, 200, "existing credential remains");
});

const v2 = () =>
  JSON.parse(readFileSync(new URL("./usage-example.v2.json", import.meta.url), "utf8"));
const sendV2 = (f, data) => send(f, data, { version: 2 });
const exportV2 = (f, token = f.env.USAGE_EXPORT_TOKEN) =>
  f.doFetch(
    new Request("https://feedback.test/v2/usage/export/2026-12", {
      headers: { Authorization: "Bearer " + token },
    }),
  );

test("v2 counts the Korean pack and another reader in the same summary", async (t) => {
  const f = fixture(t);
  at(f, DAY0);
  const body = v2();
  body.sessions.push({
    ...body.sessions[0],
    source: "ko",
    reader: "pack-korean",
    fallback: "none",
  });
  assert.equal((await sendV2(f, body)).status, 200);
  const { days } = await (await exportV2(f)).json();
  assert.deepEqual(days[0].sessions.map((s) => s.reader).sort(), ["pack-eslav", "pack-korean"]);
});

test("v2 accepts every recognition pack in the Core language registry", () => {
  const registry = new URL("../../core/config/language-registry.v1.json", import.meta.url);
  const { languages } = JSON.parse(readFileSync(registry, "utf8"));
  const body = v2();
  for (const { tag, readers = [] } of languages) {
    for (const { kind, id } of readers) {
      if (kind !== "pack") continue;
      body.sessions[0].source = tag;
      body.sessions[0].reader = `pack-${id}`;
      assert.ok(parseUsage(JSON.stringify(body)), `${tag}: pack-${id}`);
    }
  }
});

test("only allowlisted versions reach isolated counters, including legacy requests", async (t) => {
  const f = fixture(t);
  for (const allowed of [undefined, "", "*", "0.16.0-rc.1", "0.16.1"]) {
    f.env.USAGE_RELEASE_VERSIONS = allowed;
    assert.equal((await sendV2(f, v2())).status, 503);
    assert.equal((await send(f, summary())).status, 503);
  }
  f.env.USAGE_RELEASE_VERSIONS = "0.16.0";
  const mixed = v2();
  mixed.sessions.push({ ...mixed.sessions[0], version: "0.16.1" });
  assert.equal((await sendV2(f, mixed)).status, 503);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM usage_days").get().n, 0);
});

test("v2 exports count affected sessions exactly once and never infer errors for v1", async (t) => {
  const f = fixture(t);
  at(f, DAY0);
  const current = v2();
  const { errorCounts, ...old } = current.sessions[0];
  assert.equal((await send(f, summary([old]))).status, 200);
  assert.equal((await sendV2(f, current)).status, 200);
  assert.equal((await sendV2(f, current)).status, 200);
  assert.equal((await exportV2(f, f.env.ARCHIVE_READ_TOKEN)).status, 404);
  const data = await (await exportV2(f)).json();
  assert.equal(data.schema, 2);
  assert.equal(data.days[0].summaries, 2);
  const [row] = data.days[0].sessions;
  assert.deepEqual(row.errorCounts, errorCounts);
  assert.equal(row.measuredSessions, 7);
  assert.deepEqual(row.latency, [2, 2, 2, 2, 2, 2, 2]);
  assert.equal((await sendV2(f, { ...current, summary: randomUUID() })).status, 200);
  const merged = (await (await exportV2(f)).json()).days[0].sessions[0];
  assert.equal(merged.measuredSessions, 14);
  assert.equal(merged.errorCounts.OCR_FAILED, 2);
  assert.equal(merged.errorCounts.TRANSLATION_TIMEOUT, 14);
  const previous = await (await exportMonth(f, "2026-12")).json();
  assert.equal(previous.schema, 1);
  assert.ok(!("errorCounts" in previous.days[0].sessions[0]));
  at(f, Date.UTC(2028, 0, 14));
  await f.sweep();
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM usage_errors").get().n, 0);
});

test("v2 rejects free text, uncatalogued values, malformed counts and side channels", async (t) => {
  const f = fixture(t);
  const current = v2();
  const counts = current.sessions[0].errorCounts;
  for (const patch of [
    { errorCounts: undefined },
    { errorCounts: [] },
    { errorCounts: { ...counts, ACCOUNT: 1 } },
    { errorCounts: { ...counts, OCR_FAILED: "local/path" } },
    ...[-1, 1.5, 8].map((n) => ({ errorCounts: { ...counts, OCR_FAILED: n } })),
    { source: "abc" },
    { reader: "private-name" },
    { fallback: "private-name" },
    { payload: "{}" },
    { path: "private/path" },
    { rawError: "boom" },
    { measuredSessions: 7 },
  ]) {
    const malicious = { ...current, sessions: [{ ...current.sessions[0], ...patch }] };
    assert.equal((await sendV2(f, malicious)).status, 400);
  }
  assert.equal((await send(f, current)).status, 400);
  assert.equal((await sendV2(f, summary())).status, 400);
  assert.equal(f.db.prepare("SELECT COUNT(*) AS n FROM usage_seen").get().n, 0);
});

test("v3 counts each installation and affected installation once per period, without exporting identifiers", async (t) => {
  const f = fixture(t);
  at(f, DAY0);
  const a = randomUUID(),
    b = randomUUID();
  const v3 = (id, failed = 0, month = "2026-12") => ({
    schema: 3,
    summary: randomUUID(),
    installation: { month, id },
    sessions: [
      row({
        errorCounts: {
          CAPTURE_FAILED: 0,
          DISPLAY_CHANGED: 0,
          OCR_FAILED: failed,
          OVERLAY_SEND_FAILED: 0,
          TRANSLATION_FAILED: 0,
          TRANSLATION_TIMEOUT: 0,
        },
      }),
    ],
  });
  const first = v3(a, 1);
  for (const body of [first, first, v3(a, 2), v3(b), v3(a, 1, "2026-11")])
    assert.equal((await send(f, body, { version: 3 })).status, 200);
  at(f, DAY0 + DAY);
  await send(f, v3(a, 1), { version: 3 });
  await send(f, summary());
  const get = async (month, version = 3) =>
    (
      await f.doFetch(
        new Request("https://feedback.test/v" + version + "/usage/export/" + month, {
          headers: { Authorization: "Bearer " + f.env.USAGE_EXPORT_TOKEN },
        }),
      )
    ).json();
  let data = await get("2026-12");
  assert.equal(data.installations.activeInstallations, 2);
  assert.equal(data.installations.affectedInstallations.OCR_FAILED, 1);
  assert.deepEqual(
    data.days.map((d) => d.installations.activeInstallations),
    [2, 1],
  );
  assert.equal(data.days[0].summaries, 4); // duplicate summary excluded; old-month token still counts sessions
  assert.equal((await get("2026-12", 2)).installations, undefined);
  assert.ok(!JSON.stringify(data).includes(a) && !JSON.stringify(data).includes(b));
  assert.ok(!JSON.stringify(f.db.prepare("SELECT * FROM usage_device_seen").all()).includes(a));
  assert.equal((await send(f, v3("hardware-fingerprint"), { version: 3 })).status, 400);
  at(f, Date.UTC(2027, 0, 1, 12));
  await send(f, v3(randomUUID(), 0, "2027-01"), { version: 3 });
  data = await get("2026-12");
  assert.equal(data.installations.activeInstallations, 2);
  assert.equal(
    f.db.prepare("SELECT COUNT(*) n FROM usage_device_seen WHERE period LIKE '2026-%'").get().n,
    0,
  );
  assert.equal((await get("2027-01")).installations.activeInstallations, 1);
  // The old 13-month disclosure remains true for v1/v2 reports.
  // Archived v3 totals survive without summary IDs or membership digests.
  const recent = await get("2026-12");
  assert.equal(recent.days[1].summaries, 2);
  at(f, Date.UTC(2028, 2, 1, 12));
  await f.sweep();
  const archived = await get("2026-12");
  assert.deepEqual(archived.installations, recent.installations);
  assert.equal(recent.days[0].coverage, "all-reporting-schemas");
  assert.equal(archived.days[0].coverage, "schema3-only");
  assert.deepEqual(archived.days[0], { ...recent.days[0], coverage: "schema3-only" });
  assert.equal(archived.days[1].summaries, 1);
  assert.deepEqual(archived.days[1].installations, recent.days[1].installations);
  assert.equal(
    archived.days[1].sessions[0].latency.reduce((a, b) => a + b, 0),
    3,
  );
  assert.equal(archived.days[1].sessions[0].measuredSessions, 3);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM usage_seen").get().n, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM usage_device_seen").get().n, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM usage_days").get().n, 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM usage_days_archive").get().n, 3);
});

test("schema 3 shared desktop fixture validates exactly", async (t) => {
  const f = fixture(t);
  at(f, DAY0);
  const raw = readFileSync(new URL("./usage-example.v3.json", import.meta.url), "utf8");
  assert.equal((await send(f, null, { raw, version: 3 })).status, 200);
});
