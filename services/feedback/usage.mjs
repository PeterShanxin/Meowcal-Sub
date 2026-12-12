import {
  DIMENSIONS,
  LATENCY_BUCKETS,
  MAX_BODY_BYTES,
  SCHEMA_VERSION,
  parseUsage,
} from "./usage-schema.mjs";

const DAY = 86400000;
const RETENTION_MONTHS = 13;
// Retries after a lost response repeat the same summary id within this window.
const DEDUPE_DAYS = 8;
export const DAILY_SUMMARIES = 5000;
export const DAILY_KEYS = 5000;
const MONTH = /^\/v1\/usage\/export\/(\d{4}-(?:0[1-9]|1[0-2]))$/;
const LATENCY = Array.from({ length: LATENCY_BUCKETS }, (_, i) => "l" + i);

const reply = (status, fields = {}) =>
  Response.json(fields, {
    status,
    headers: { "Cache-Control": "no-store", ...(status === 503 ? { "Retry-After": "30" } : {}) },
  });

export async function hasBearer(request, token) {
  if (!token || token.length < 32) return false;
  const header = request.headers.get("Authorization") ?? "";
  if (header.length > 512) return false;
  const digest = async (input) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input)));
  const [actual, expected] = await Promise.all([digest(header), digest("Bearer " + token)]);
  return crypto.subtle.timingSafeEqual(actual, expected);
}

// Handles the usage routes in the stateless Worker; null means "not a usage route".
export async function routeUsage(request, env, pathname) {
  const counters = () => env.USAGE.get(env.USAGE.idFromName("counters"));
  if (pathname === "/v1/usage" && request.method === "POST") {
    const length = request.headers.get("Content-Length");
    if (request.headers.get("Content-Type") !== "application/json") return reply(415);
    if (!/^\d+$/.test(length) || Number(length) < 2 || Number(length) > MAX_BODY_BYTES)
      return reply(413);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (!(await env.USAGE_LIMIT.limit({ key: ip })).success) return reply(429);
    return counters().fetch(request);
  }
  if (MONTH.test(pathname) && request.method === "GET") {
    return (await hasBearer(request, env.USAGE_EXPORT_TOKEN))
      ? counters().fetch(request)
      : reply(404);
  }
  return null;
}

const dayOf = (time) => new Date(time).toISOString().slice(0, 10);

// First day that is no longer kept: the same calendar day 13 months back,
// clamped to the end of a shorter month.
export function retentionCutoff(now) {
  const d = new Date(now);
  const first = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - RETENTION_MONTHS, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d.getUTCDate(), last));
  return first.toISOString().slice(0, 10);
}

class Full extends Error {}

export class UsageCounters {
  constructor(ctx) {
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.now = () => Date.now();
    this.sql.exec(`CREATE TABLE IF NOT EXISTS usage_days (
      day TEXT PRIMARY KEY, summaries INTEGER NOT NULL
    )`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS usage_counters (
      day TEXT NOT NULL, ${DIMENSIONS.map((d) => d + " TEXT NOT NULL").join(", ")},
      ${LATENCY.map((l) => l + " INTEGER NOT NULL").join(", ")},
      PRIMARY KEY (day, ${DIMENSIONS.join(", ")})
    ) WITHOUT ROWID`);
    // Random per-summary ids only; they carry no installation identity and expire quickly.
    this.sql.exec("CREATE TABLE IF NOT EXISTS usage_seen (id TEXT PRIMARY KEY, day TEXT NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS usage_seen_day ON usage_seen(day)");
  }

  prune(now) {
    const cutoff = retentionCutoff(now);
    this.sql.exec("DELETE FROM usage_counters WHERE day<?", cutoff);
    this.sql.exec("DELETE FROM usage_days WHERE day<?", cutoff);
    this.sql.exec("DELETE FROM usage_seen WHERE day<?", dayOf(now - DEDUPE_DAYS * DAY));
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    const now = this.now();
    if (request.method === "GET") return this.export(pathname.match(MONTH)[1], now);
    if (pathname === "/prune") {
      this.storage.transactionSync(() => this.prune(now));
      return reply(200);
    }
    const text = await readBody(request);
    const usage = text === null ? null : parseUsage(text);
    if (!usage) return reply(400, { error: "USAGE_INVALID" });
    try {
      this.storage.transactionSync(() => this.accept(usage, now));
    } catch (error) {
      if (error instanceof Full) return reply(429);
      throw error;
    }
    return reply(200, { accepted: true });
  }

  accept({ summary, rows }, now) {
    const day = dayOf(now);
    this.prune(now);
    if (this.sql.exec("SELECT 1 FROM usage_seen WHERE id=?", summary).toArray().length) return;
    this.sql.exec("INSERT OR IGNORE INTO usage_days (day, summaries) VALUES (?, 0)", day);
    const today = this.sql.exec("SELECT summaries FROM usage_days WHERE day=?", day).toArray()[0];
    if (today.summaries >= DAILY_SUMMARIES) throw new Full();
    const columns = ["day", ...DIMENSIONS, ...LATENCY];
    const upsert = `INSERT INTO usage_counters (${columns.join(",")})
      VALUES (${columns.map(() => "?").join(",")})
      ON CONFLICT (day, ${DIMENSIONS.join(",")}) DO UPDATE SET
      ${LATENCY.map((l) => `${l}=${l}+excluded.${l}`).join(",")}`;
    for (const row of rows)
      this.sql.exec(upsert, day, ...DIMENSIONS.map((d) => row[d]), ...row.latency);
    // Bounds storage against a flood of distinct dimension values.
    const keys = this.sql.exec("SELECT COUNT(*) AS n FROM usage_counters WHERE day=?", day);
    if (keys.toArray()[0].n > DAILY_KEYS) throw new Full();
    this.sql.exec("UPDATE usage_days SET summaries=summaries+1 WHERE day=?", day);
    this.sql.exec("INSERT INTO usage_seen (id, day) VALUES (?, ?)", summary, day);
  }

  export(month, now) {
    this.storage.transactionSync(() => this.prune(now));
    const days = this.sql
      .exec("SELECT day, summaries FROM usage_days WHERE day LIKE ? ORDER BY day", month + "-%")
      .toArray();
    return reply(200, {
      schema: SCHEMA_VERSION,
      days: days.map(({ day, summaries }) => ({
        day,
        summaries,
        sessions: this.sql
          .exec(`SELECT * FROM usage_counters WHERE day=? ORDER BY ${DIMENSIONS.join(",")}`, day)
          .toArray()
          .map((row) => ({
            ...Object.fromEntries(DIMENSIONS.map((d) => [d, row[d]])),
            latency: LATENCY.map((l) => row[l]),
          })),
      })),
    });
  }
}

async function readBody(request) {
  const size = Number(request.headers.get("Content-Length"));
  if (!Number.isSafeInteger(size) || size < 2 || size > MAX_BODY_BYTES || !request.body)
    return null;
  const reader = request.body.getReader();
  const bytes = new Uint8Array(size);
  let written = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (written + value.length > size) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, written);
      written += value.length;
    }
    return written === size ? new TextDecoder("utf-8", { fatal: true }).decode(bytes) : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}
