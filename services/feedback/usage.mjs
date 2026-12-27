import {
  DIMENSIONS,
  LATENCY_BUCKETS,
  MAX_BODY_BYTES,
  ERROR_CODES,
  parseUsage,
} from "./usage-schema.mjs";

const DAY = 86400000;
const RETENTION_MONTHS = 13;
// Retries after a lost response repeat the same summary id within this window.
const DEDUPE_DAYS = 8;
export const DAILY_SUMMARIES = 5000;
export const DAILY_KEYS = 5000;
const MONTH = /^\/v([12])\/usage\/export\/(\d{4}-(?:0[1-9]|1[0-2]))$/;
const ERROR_COLUMNS = ERROR_CODES.map((_, i) => "e" + i);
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

const DASHBOARD_BEARER = /^Bearer ([0-9a-f]{64})$/;

// The dashboard keeps its credential. The Worker holds only the SHA-256 digest
// of the 64 hex characters, so granting access never moves the credential.
async function hasDigestedBearer(request, digest) {
  const [, token] = DASHBOARD_BEARER.exec(request.headers.get("Authorization")) ?? [];
  if (!token || digest?.length !== 64) return false;
  const encode = (text) => new TextEncoder().encode(text);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", encode(token)));
  const actual = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return crypto.subtle.timingSafeEqual(encode(actual), encode(digest));
}

// Handles the usage routes in the stateless Worker; null means "not a usage route".
export async function routeUsage(request, env, pathname) {
  const counters = () => env.USAGE.get(env.USAGE.idFromName("counters"));
  if ((pathname === "/v1/usage" || pathname === "/v2/usage") && request.method === "POST") {
    const length = request.headers.get("Content-Length");
    if (request.headers.get("Content-Type") !== "application/json") return reply(415);
    if (!/^\d+$/.test(length) || Number(length) < 2 || Number(length) > MAX_BODY_BYTES)
      return reply(413);
    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (!(await env.USAGE_LIMIT.limit({ key: ip })).success) return reply(429);
    return counters().fetch(request);
  }
  if (MONTH.test(pathname) && request.method === "GET") {
    const allowed =
      (await hasBearer(request, env.USAGE_EXPORT_TOKEN)) ||
      (await hasDigestedBearer(request, env.USAGE_DASHBOARD_TOKEN_SHA256));
    return allowed ? counters().fetch(request) : reply(404);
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
  constructor(ctx, env) {
    this.env = env;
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
    // A separate table keeps v1 installations and stored rows compatible.
    // Only v2 sessions have a measured error denominator.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS usage_errors (
      day TEXT NOT NULL, ${DIMENSIONS.map((d) => d + " TEXT NOT NULL").join(", ")},
      measured INTEGER NOT NULL,
      ${ERROR_COLUMNS.map((c) => c + " INTEGER NOT NULL").join(", ")},
      PRIMARY KEY (day, ${DIMENSIONS.join(", ")})
    ) WITHOUT ROWID`);
    // Random per-summary ids only; they carry no installation identity and expire quickly.
    this.sql.exec("CREATE TABLE IF NOT EXISTS usage_seen (id TEXT PRIMARY KEY, day TEXT NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS usage_seen_day ON usage_seen(day)");
  }

  prune(now) {
    const cutoff = retentionCutoff(now);
    this.sql.exec("DELETE FROM usage_counters WHERE day<?", cutoff);
    this.sql.exec("DELETE FROM usage_errors WHERE day<?", cutoff);
    this.sql.exec("DELETE FROM usage_days WHERE day<?", cutoff);
    this.sql.exec("DELETE FROM usage_seen WHERE day<?", dayOf(now - DEDUPE_DAYS * DAY));
  }

  async fetch(request) {
    const { pathname } = new URL(request.url);
    const now = this.now();
    if (request.method === "GET") {
      const [, version, month] = pathname.match(MONTH);
      return this.export(month, now, Number(version));
    }
    if (pathname === "/prune") {
      this.storage.transactionSync(() => this.prune(now));
      return reply(200);
    }
    const text = await readBody(request);
    const usage = text === null ? null : parseUsage(text);
    if (!usage || pathname !== "/v" + usage.schema + "/usage") {
      return reply(400, { error: "USAGE_INVALID" });
    }
    // Fail closed in production until each stable release is listed. Staging
    // and local fixtures use an independent binding and separate storage.
    const versions = new Set(
      (this.env.USAGE_RELEASE_VERSIONS ?? "").split(",").map((v) => v.trim()),
    );
    if (usage.rows.some((row) => !versions.has(row.version))) {
      return reply(503, { error: "USAGE_UNAVAILABLE" });
    }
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
    const measurements = ["measured", ...ERROR_COLUMNS];
    const errorColumns = ["day", ...DIMENSIONS, ...measurements];
    const recordErrors = `INSERT INTO usage_errors (${errorColumns.join(",")})
      VALUES (${errorColumns.map(() => "?").join(",")})
      ON CONFLICT (day, ${DIMENSIONS.join(",")}) DO UPDATE SET
      ${measurements.map((c) => `${c}=${c}+excluded.${c}`).join(",")}`;
    for (const row of rows) {
      const key = [day, ...DIMENSIONS.map((d) => row[d])];
      this.sql.exec(upsert, ...key, ...row.latency);
      if (row.errorCounts)
        this.sql.exec(
          recordErrors,
          ...key,
          row.latency.reduce((a, b) => a + b, 0),
          ...ERROR_CODES.map((code) => row.errorCounts[code]),
        );
    }
    // Bounds storage against a flood of distinct dimension values.
    const keys = this.sql.exec("SELECT COUNT(*) AS n FROM usage_counters WHERE day=?", day);
    if (keys.toArray()[0].n > DAILY_KEYS) throw new Full();
    this.sql.exec("UPDATE usage_days SET summaries=summaries+1 WHERE day=?", day);
    this.sql.exec("INSERT INTO usage_seen (id, day) VALUES (?, ?)", summary, day);
  }

  export(month, now, schema) {
    this.storage.transactionSync(() => this.prune(now));
    const days = this.sql
      .exec("SELECT day, summaries FROM usage_days WHERE day LIKE ? ORDER BY day", month + "-%")
      .toArray();
    return reply(200, {
      schema,
      days: days.map(({ day, summaries }) => ({
        day,
        summaries,
        sessions: this.sql
          .exec(
            `SELECT * FROM usage_counters LEFT JOIN usage_errors
            USING (day, ${DIMENSIONS.join(",")}) WHERE day=? ORDER BY ${DIMENSIONS.join(",")}`,
            day,
          )
          .toArray()
          .map((row) => ({
            ...Object.fromEntries(DIMENSIONS.map((d) => [d, row[d]])),
            latency: LATENCY.map((l) => row[l]),
            ...(schema === 2
              ? {
                  measuredSessions: row.measured ?? 0,
                  errorCounts: Object.fromEntries(
                    ERROR_CODES.map((c, i) => [c, row[ERROR_COLUMNS[i]] ?? 0]),
                  ),
                }
              : {}),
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
