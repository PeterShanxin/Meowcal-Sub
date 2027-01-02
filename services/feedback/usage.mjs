import {
  DIMENSIONS,
  LATENCY_BUCKETS,
  MAX_BODY_BYTES,
  ERROR_CODES,
  parseUsage,
} from "./usage-schema.mjs";

import {
  initDeviceCounters,
  deviceObservation,
  acceptDeviceCounters,
  pruneDeviceCounters,
  exportDeviceCounters,
} from "./usage-devices.mjs";
import {
  initEstimateCounters,
  acceptEstimateCounters,
  exportEstimatedCounters,
} from "./usage-estimates.mjs";
import { initLineCounters, acceptLineCounters, exportLineCounters } from "./usage-lines.mjs";
import { initThemeCounters, acceptThemeCounters, exportThemeCounters } from "./usage-themes.mjs";

const DAY = 86400000;
const RETENTION_MONTHS = 13;
// Retries after a lost response repeat the same summary id within this window.
const DEDUPE_DAYS = 8;
export const DAILY_SUMMARIES = 5000;
export const DAILY_KEYS = 5000;
const MONTH = /^\/v([12345])\/usage\/export\/(\d{4}-(?:0[1-9]|1[0-2]))$/;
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
  if (/^\/v[12345]\/usage$/.test(pathname) && request.method === "POST") {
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

function initAggregateCounters(sql, suffix = "") {
  sql.exec(`CREATE TABLE IF NOT EXISTS usage_days${suffix} (
    day TEXT PRIMARY KEY, summaries INTEGER NOT NULL
  )`);
  sql.exec(`CREATE TABLE IF NOT EXISTS usage_counters${suffix} (
    day TEXT NOT NULL, ${DIMENSIONS.map((d) => d + " TEXT NOT NULL").join(", ")},
    ${LATENCY.map((l) => l + " INTEGER NOT NULL").join(", ")},
    PRIMARY KEY (day, ${DIMENSIONS.join(", ")})
  ) WITHOUT ROWID`);
  // A separate table keeps v1 installations and stored rows compatible.
  // Only v2 sessions have a measured error denominator.
  sql.exec(`CREATE TABLE IF NOT EXISTS usage_errors${suffix} (
    day TEXT NOT NULL, ${DIMENSIONS.map((d) => d + " TEXT NOT NULL").join(", ")},
    measured INTEGER NOT NULL,
    ${ERROR_COLUMNS.map((c) => c + " INTEGER NOT NULL").join(", ")},
    PRIMARY KEY (day, ${DIMENSIONS.join(", ")})
  ) WITHOUT ROWID`);
}

class Full extends Error {}

export class UsageCounters {
  constructor(ctx, env) {
    this.env = env;
    this.storage = ctx.storage;
    this.sql = ctx.storage.sql;
    this.now = () => Date.now();
    initAggregateCounters(this.sql);
    // Only schema 3 reports, with the new disclosed retention, are archived.
    // Existing reports keep their original 13-month policy.
    initAggregateCounters(this.sql, "_archive");
    initAggregateCounters(this.sql, "_v4_archive");
    // Random per-summary ids only; they carry no installation identity and expire quickly.
    this.sql.exec("CREATE TABLE IF NOT EXISTS usage_seen (id TEXT PRIMARY KEY, day TEXT NOT NULL)");
    this.sql.exec("CREATE INDEX IF NOT EXISTS usage_seen_day ON usage_seen(day)");
    initDeviceCounters(this.sql);
    initEstimateCounters(this.sql);
    initLineCounters(this.sql);
    initThemeCounters(this.sql);
  }

  prune(now) {
    const cutoff = retentionCutoff(now);
    pruneDeviceCounters(this.sql, dayOf(now));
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
    // A contribution is tied to its original UTC day, not the arrival date.
    // The maximum age is shorter than the dedupe lifetime, so an expired retry
    // cannot be accepted under the same contribution a second time.
    if (
      usage.contribution &&
      (usage.contribution.day > dayOf(now) ||
        usage.contribution.day < dayOf(now - (DEDUPE_DAYS - 1) * DAY))
    ) {
      return reply(400, { error: "USAGE_INVALID" });
    }
    try {
      const observations = await deviceObservation(usage, dayOf(now));
      this.storage.transactionSync(() => this.accept(usage, now, observations));
    } catch (error) {
      if (error instanceof Full) return reply(429);
      throw error;
    }
    return reply(200, { accepted: true });
  }

  accept({ schema, summary, rows, contribution, theme }, now, observations = []) {
    const received = dayOf(now);
    const day = contribution?.day ?? received;
    this.prune(now);
    if (this.sql.exec("SELECT 1 FROM usage_seen WHERE id=?", summary).toArray().length) return;
    this.sql.exec("INSERT OR IGNORE INTO usage_days (day, summaries) VALUES (?, 0)", day);
    const today = this.sql.exec("SELECT summaries FROM usage_days WHERE day=?", day).toArray()[0];
    if (today.summaries >= DAILY_SUMMARIES) throw new Full();
    if (
      contribution &&
      this.sql.exec("SELECT COUNT(*) AS n FROM usage_seen WHERE day=?", received).toArray()[0].n >=
        DAILY_SUMMARIES
    ) {
      throw new Full();
    }
    this.recordRows(rows, day);
    // Bounds storage against a flood of distinct dimension values.
    const keys = this.sql.exec("SELECT COUNT(*) AS n FROM usage_counters WHERE day=?", day);
    if (keys.toArray()[0].n > DAILY_KEYS) throw new Full();
    this.sql.exec("UPDATE usage_days SET summaries=summaries+1 WHERE day=?", day);
    if (schema === 3) {
      this.sql.exec("INSERT OR IGNORE INTO usage_days_archive (day, summaries) VALUES (?, 0)", day);
      this.recordRows(rows, day, "_archive");
      this.sql.exec("UPDATE usage_days_archive SET summaries=summaries+1 WHERE day=?", day);
    }
    // Schema 5 agreed to the same long-term totals, so both share one archive.
    if (schema >= 4) {
      this.sql.exec("INSERT OR IGNORE INTO usage_days_v4_archive (day, summaries) VALUES (?, 0)", day);
      this.recordRows(rows, day, "_v4_archive");
      this.sql.exec("UPDATE usage_days_v4_archive SET summaries=summaries+1 WHERE day=?", day);
      acceptEstimateCounters(this.sql, contribution);
    }
    if (schema >= 5) {
      acceptLineCounters(this.sql, rows, day);
      acceptThemeCounters(this.sql, theme, contribution);
    }
    this.sql.exec("INSERT INTO usage_seen (id, day) VALUES (?, ?)", summary, received);
    acceptDeviceCounters(this.sql, observations);
  }

  recordRows(rows, day, suffix = "") {
    const columns = ["day", ...DIMENSIONS, ...LATENCY];
    const upsert = `INSERT INTO usage_counters${suffix} (${columns.join(",")})
      VALUES (${columns.map(() => "?").join(",")})
      ON CONFLICT (day, ${DIMENSIONS.join(",")}) DO UPDATE SET
      ${LATENCY.map((l) => `${l}=${l}+excluded.${l}`).join(",")}`;
    const measurements = ["measured", ...ERROR_COLUMNS];
    const errorColumns = ["day", ...DIMENSIONS, ...measurements];
    const recordErrors = `INSERT INTO usage_errors${suffix} (${errorColumns.join(",")})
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
  }

  export(month, now, schema) {
    this.storage.transactionSync(() => this.prune(now));
    const cutoff = retentionCutoff(now);
    // The recent view includes all schemas; expired days use separate
    // schema 3 and later aggregates. Never add the archive to the recent view.
    const extraDays =
      schema >= 4
        ? "UNION ALL SELECT day, summaries FROM usage_days_v4_archive WHERE day LIKE ? AND day<?"
        : "";
    const days = this.sql
      .exec(
        `SELECT day, SUM(summaries) AS summaries FROM (
          SELECT day, summaries FROM usage_days WHERE day LIKE ? AND day>=?
          UNION ALL
          SELECT day, summaries FROM usage_days_archive WHERE day LIKE ? AND day<?
          ${extraDays}
         ) GROUP BY day ORDER BY day`,
        month + "-%",
        cutoff,
        month + "-%",
        cutoff,
        ...(schema >= 4 ? [month + "-%", cutoff] : []),
      )
      .toArray();
    const counts = (period) =>
      schema >= 4 ? exportEstimatedCounters(this.sql, period) : exportDeviceCounters(this.sql, period);
    const themes = (period) =>
      schema >= 5 ? { themes: exportThemeCounters(this.sql, period) } : {};
    const archived = { 3: "schema3-only", 4: "schema3-and-4", 5: "schema3-and-later" }[schema];
    return reply(200, {
      schema,
      ...(schema >= 3 ? { month, installations: counts(month) } : {}),
      ...themes(month),
      days: days.map(({ day, summaries }) => {
        const lines = schema >= 5 ? exportLineCounters(this.sql, day) : null;
        return {
          day,
          summaries,
          ...(schema >= 3
            ? {
                installations: counts(day),
                coverage: day < cutoff ? archived : "all-reporting-schemas",
              }
            : {}),
          ...themes(day),
          sessions: this.exportRows(day, cutoff, schema).map((row) => ({
            ...Object.fromEntries(DIMENSIONS.map((d) => [d, row[d]])),
            latency: LATENCY.map((l) => row[l]),
            ...(schema >= 2
              ? {
                  measuredSessions: row.measured ?? 0,
                  errorCounts: Object.fromEntries(
                    ERROR_CODES.map((c, i) => [c, row[ERROR_COLUMNS[i]] ?? 0]),
                  ),
                }
              : {}),
            ...(lines ? { lines: lines(row) } : {}),
          })),
        };
      }),
    });
  }

  exportRows(day, cutoff, schema) {
    const read = (suffix) =>
      this.sql
        .exec(
          `SELECT * FROM usage_counters${suffix}
          LEFT JOIN usage_errors${suffix}
          USING (day, ${DIMENSIONS.join(",")}) WHERE day=? ORDER BY ${DIMENSIONS.join(",")}`,
          day,
        )
        .toArray();
    if (day >= cutoff) return read("");
    const legacy = read("_archive");
    if (schema < 4) return legacy;
    const rows = new Map();
    for (const row of [...legacy, ...read("_v4_archive")]) {
      const key = JSON.stringify(DIMENSIONS.map((dimension) => row[dimension]));
      const existing = rows.get(key);
      if (!existing) rows.set(key, row);
      else {
        for (const column of [...LATENCY, "measured", ...ERROR_COLUMNS])
          existing[column] = (existing[column] ?? 0) + (row[column] ?? 0);
      }
    }
    return [...rows.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row);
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
