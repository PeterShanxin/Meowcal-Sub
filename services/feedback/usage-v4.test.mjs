import assert from "node:assert/strict";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import test from "node:test";
import { routeUsage, UsageCounters } from "./usage.mjs";
import { parseUsage } from "./usage-schema.mjs";
import { parseUsageExport } from "../../scripts/adoption-dashboard/usage-export.mjs";

const fixture = (version) =>
  JSON.parse(readFileSync(new URL(`./usage-example.v${version}.json`, import.meta.url), "utf8"));
const v4 = (day, firstDay, firstMonth, dayErrors = [], monthErrors = []) => {
  const body = fixture(4);
  body.summary = randomUUID();
  body.contribution = { day, firstDay, firstMonth, dayErrors, monthErrors };
  body.sessions[0].version = "0.20.1";
  return body;
};
function receiver(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  if (!crypto.subtle.timingSafeEqual)
    Object.defineProperty(crypto.subtle, "timingSafeEqual", { value: timingSafeEqual });
  const sql = {
    exec(query, ...args) {
      const rows = db.prepare(query).all(...args);
      return { toArray: () => rows };
    },
  };
  const storage = {
    sql,
    transactionSync(work) {
      db.exec("BEGIN");
      try {
        const result = work();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  const env = {
    USAGE_RELEASE_VERSIONS: "0.20.1,0.16.0",
    USAGE_EXPORT_TOKEN: "u".repeat(48),
    USAGE_LIMIT: { limit: async () => ({ success: true }) },
  };
  const counters = new UsageCounters({ storage }, env);
  env.USAGE = { idFromName: () => 1, get: () => ({ fetch: (request) => counters.fetch(request) }) };
  const when = (day) => (counters.now = () => Date.parse(day + "T12:00:00Z"));
  when("2027-01-01");
  const post = (body, version = body.schema) => {
    const bytes = Buffer.from(JSON.stringify(body));
    const path = `/v${version}/usage`;
    return routeUsage(
      new Request("https://receiver.test" + path, {
        method: "POST",
        body: bytes,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(bytes.length),
        },
      }),
      env,
      path,
    );
  };
  const get = (schema, month, auth = true) => {
    const path = `/v${schema}/usage/export/${month}`;
    return routeUsage(
      new Request("https://receiver.test" + path, {
        headers: auth ? { Authorization: "Bearer " + env.USAGE_EXPORT_TOKEN } : {},
      }),
      env,
      path,
    );
  };
  return { db, when, post, get };
}

test("v4 is explicit and does not accept an installation identifier or unobserved error", () => {
  const valid = v4("2027-01-01", true, true, ["OCR_FAILED"], ["OCR_FAILED"]);
  assert.equal(parseUsage(JSON.stringify(valid)).schema, 4);
  for (const invalid of [
    { ...valid, installation: { id: randomUUID(), month: "2027-01" } },
    { ...valid, contribution: { ...valid.contribution, day: "2027-02-30" } },
    { ...valid, contribution: { ...valid.contribution, dayErrors: ["OCR_FAILED", "OCR_FAILED"] } },
    { ...valid, contribution: { ...valid.contribution, monthErrors: ["UNKNOWN"] } },
    { ...valid, contribution: { ...valid.contribution, firstDay: 1 } },
  ]) assert.equal(parseUsage(JSON.stringify(invalid)), null);
  assert.equal(parseUsage(JSON.stringify(fixture(3))).schema, 3);
});

test("v4 receipt, lost-response retry, day/month contributions, legacy export and no device digest", async (t) => {
  const { db, when, post, get } = receiver(t);
  const first = v4("2027-01-01", true, true, ["OCR_FAILED"], ["OCR_FAILED"]);
  const report = v4("2027-01-01", true, true);
  for (const body of [first, report, first]) {
    const response = await post(body);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { accepted: true });
  }
  when("2027-01-02");
  const next = v4("2027-01-02", true, false, ["OCR_FAILED"]);
  assert.equal((await post(next)).status, 200);
  const value = await (await get(4, "2027-01")).json();
  assert.equal(value.schema, 4);
  assert.equal(value.installations.activeInstallations, 2);
  assert.equal(value.installations.affectedInstallations.OCR_FAILED, 1);
  assert.equal(value.installations.estimated, true);
  assert.equal(value.days[0].summaries, 2);
  assert.equal(value.days[1].installations.activeInstallations, 1);
  assert.equal(value.days[1].installations.affectedInstallations.OCR_FAILED, 1);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM usage_device_seen").get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM usage_seen").get().n, 3);
  assert.equal((await get(4, "2027-01", false)).status, 404);
  assert.equal((await post(first, 3)).status, 400);
  const legacy = await (await get(3, "2027-01")).json();
  assert.equal(legacy.schema, 3);
  assert.equal(legacy.installations, null);
  assert.equal(parseUsageExport(JSON.stringify(value)).monthlyInstallations[0].estimated, true);
  assert.ok(!JSON.stringify(value).includes(first.summary));
});

test("late contribution keeps its original UTC period; lost first report may leave error estimate above active", async (t) => {
  const { when, post, get } = receiver(t);
  const missing = v4("2026-12-31", false, false, ["OCR_FAILED"], ["OCR_FAILED"]);
  assert.equal((await post(missing)).status, 200);
  const december = await (await get(4, "2026-12")).json();
  assert.equal(december.installations.activeInstallations, 0);
  assert.equal(december.installations.affectedInstallations.OCR_FAILED, 1);
  assert.equal(december.days[0].day, "2026-12-31");
  assert.equal((await (await get(4, "2027-01")).json()).installations, null);
  assert.equal(parseUsageExport(JSON.stringify(december)).monthlyInstallations[0].estimated, true);
  assert.equal((await post(v4("2027-01-02", true, true))).status, 400);
  when("2027-01-09");
  assert.equal((await post(missing)).status, 400);
});

test("v4 archive retains estimates while legacy archive/export stays compatible", async (t) => {
  const { when, post, get } = receiver(t);
  const prior = fixture(3);
  prior.installation.month = "2027-01";
  const v4First = v4("2027-01-01", true, true);
  v4First.sessions[0].version = prior.sessions[0].version;
  assert.equal((await post(prior)).status, 200);
  assert.equal((await post(v4First)).status, 200);
  const before = await (await get(4, "2027-01")).json();
  assert.equal(before.installations.activeInstallations, 2);
  when("2028-03-02");
  const retained = await (await get(4, "2027-01")).json();
  assert.equal(retained.installations.activeInstallations, 2);
  assert.equal(retained.days[0].coverage, "schema3-and-4");
  assert.deepEqual(retained.days[0].sessions, before.days[0].sessions);
  const v3 = await (await get(3, "2027-01")).json();
  assert.equal(v3.days[0].coverage, "schema3-only");
  assert.equal(v3.days[0].summaries, 1);
  assert.equal(v3.installations.activeInstallations, 1);
});
