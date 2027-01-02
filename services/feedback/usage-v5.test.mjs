import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { fixture, receiver } from "./usage-fixture.mjs";
import { parseUsage } from "./usage-schema.mjs";

const missed = (timeout, failed, behind, notReady) => ({ timeout, failed, behind, notReady });
const v5 = (day, lines, { first = true, theme = { family: "sketch", origin: "default" } } = {}) => {
  const body = fixture(5);
  body.summary = randomUUID();
  body.contribution = { day, firstDay: first, firstMonth: first, dayErrors: [], monthErrors: [] };
  body.theme = theme;
  Object.assign(body.sessions[0], { version: "0.20.1", lines });
  return body;
};
const one = (total, recovered, missedSessions, reasons) => ({
  total,
  recovered,
  missedSessions,
  missed: missed(...reasons),
});

test("v5 takes only line totals that add up and themes from the fixed list", () => {
  const body = fixture(5);
  const accepts = (change) => {
    const copy = structuredClone(body);
    change(copy, copy.sessions[0].lines);
    return parseUsage(JSON.stringify(copy)) !== null;
  };
  assert.ok(accepts(() => {}));
  assert.ok(accepts((b) => (b.theme = null)));
  assert.ok(accepts((b) => (b.sessions[0].lines = one(0, 0, 0, [0, 0, 0, 0]))));
  assert.ok(accepts((b) => (b.sessions[0].lines = one(3, 1, 1, [1, 1, 0, 0]))));
  for (const change of [
    (b) => delete b.theme,
    (b) => (b.theme.mode = "dark"),
    (b) => (b.theme.family = "My theme"),
    (b) => (b.theme.origin = "unknown"),
    (b) => delete b.contribution,
    (b) => delete b.sessions[0].lines,
    (b) => (b.sessions[0].lines = null),
    (b, lines) => (lines.text = "a subtitle"),
    (b, lines) => (lines.missed.other = 1),
    (b, lines) => delete lines.missed.behind,
    (b, lines) => (lines.total = -1),
    (b, lines) => (lines.total = 1.5),
    (b, lines) => (lines.total = 10_000_001),
    (b, lines) => (lines.recovered = 690),
    (b, lines) => (lines.missedSessions = 0),
    (b, lines) => (lines.missedSessions = 8),
    (b) => (b.sessions[0].lines = one(3, 1, 1, [0, 0, 0, 0])),
    (b) => (b.sessions[0].lines = one(3, 2, 1, [1, 1, 0, 0])),
  ])
    assert.ok(!accepts(change), String(change));
  for (const schema of [1, 2, 3, 4]) assert.equal(parseUsage(JSON.stringify({ ...body, schema })), null);
});

test("lines and themes add up once per summary beside earlier schemas", async (t) => {
  const { post, get } = receiver(t);
  const first = v5("2027-01-01", one(100, 4, 2, [1, 0, 5, 0]));
  const second = v5("2027-01-01", one(50, 1, 1, [0, 2, 0, 1]), {
    first: false,
    theme: { family: "classic", origin: "returned" },
  });
  const third = v5("2027-01-01", one(0, 0, 0, [0, 0, 0, 0]), { theme: null });
  const older = fixture(4);
  older.sessions[0].version = "0.20.1";
  for (const body of [first, second, first, third, older]) assert.equal((await post(body)).status, 200);
  assert.equal((await post(first, 4)).status, 400);

  const value = await (await get(5, "2027-01")).json();
  assert.equal(value.schema, 5);
  const [row] = value.days[0].sessions;
  assert.equal(row.measuredSessions, 28);
  assert.deepEqual(row.lines, {
    sessions: 21,
    total: 150,
    recovered: 5,
    missedSessions: 3,
    missed: missed(1, 2, 5, 1),
  });
  const themes = [{ family: "sketch", origin: "default", devices: 1 }];
  assert.deepEqual(value.themes, themes);
  assert.deepEqual(value.days[0].themes, themes);
  assert.equal(value.installations.activeInstallations, 3);
  assert.ok(!JSON.stringify(value).includes(first.summary));

  const v4 = await (await get(4, "2027-01")).json();
  assert.equal(v4.days[0].sessions[0].measuredSessions, 28);
  assert.ok(!JSON.stringify(v4).includes("lines") && !("themes" in v4));
});

test("a row that only earlier schemas reported has no line measurement", async (t) => {
  const { post, get } = receiver(t);
  const older = fixture(4);
  older.sessions[0].version = "0.20.1";
  assert.equal((await post(older)).status, 200);
  const value = await (await get(5, "2027-01")).json();
  assert.equal(value.days[0].sessions[0].lines, null);
  assert.deepEqual(value.themes, []);
});

test("a late v5 summary keeps its day, and its totals outlive the 13 months", async (t) => {
  const { when, post, get } = receiver(t);
  assert.equal((await post(v5("2026-12-31", one(10, 0, 1, [0, 0, 1, 0])))).status, 200);
  assert.equal((await post(v5("2027-01-02", one(1, 0, 0, [0, 0, 0, 0])))).status, 400);
  const before = await (await get(5, "2026-12")).json();
  assert.equal(before.days[0].day, "2026-12-31");
  assert.equal(before.themes[0].devices, 1);
  when("2028-03-02");
  const after = await (await get(5, "2026-12")).json();
  assert.equal(after.days[0].coverage, "schema3-and-later");
  assert.deepEqual(after.days[0].sessions, before.days[0].sessions);
  assert.deepEqual(after.themes, before.themes);
});

test("a flood that fills the day stores no lines either", async (t) => {
  const { db, post } = receiver(t);
  const body = v5("2027-01-01", one(1, 0, 0, [0, 0, 0, 0]));
  assert.equal((await post(body)).status, 200);
  db.exec("UPDATE usage_days SET summaries=5000");
  body.summary = randomUUID();
  assert.equal((await post(body)).status, 429);
  assert.equal(db.prepare("SELECT SUM(total) AS n FROM usage_lines").get().n, 1);
});
