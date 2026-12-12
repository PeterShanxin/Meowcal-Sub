// Wire contract for opt-in usage summaries (ADR-0013). The receiver owns it:
// the app mirrors this file, and a new field needs a named product decision
// and a new SCHEMA_VERSION. USAGE_SCHEMA.md describes the same shape.

export const SCHEMA_VERSION = 1;
export const MAX_BODY_BYTES = 65_536;
export const MAX_ROWS = 256;
export const MAX_BUCKET_COUNT = 10_000;
export const MAX_SUMMARY_SESSIONS = 100_000;

// Upper bounds in milliseconds of end-to-end latency, then one bucket for
// everything slower and one for sessions that recorded no latency.
export const LATENCY_UPPER_BOUNDS_MS = [500, 1000, 2000, 4000, 8000];
export const LATENCY_BUCKETS = LATENCY_UPPER_BOUNDS_MS.length + 2;

const ENUMS = {
  arch: ["x64", "arm64"],
  profile: ["automatic", "compatibility", "custom"],
  routing: ["user", "default", "unknown"],
  backend: ["cpu", "gpu", "npu", "unknown"],
};
const TOKEN = /^[A-Za-z][A-Za-z0-9._-]{0,39}$/;
const PATTERNS = {
  version: /^(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})\.(0|[1-9]\d{0,3})$/,
  source: /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/,
  target: /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/,
  reader: TOKEN,
  fallback: TOKEN,
};
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

// Order is the storage and export column order.
export const DIMENSIONS = [
  "version",
  "arch",
  "source",
  "target",
  "profile",
  "reader",
  "routing",
  "backend",
  "fallback",
];
const ROW_KEYS = [...DIMENSIONS, "latency"].sort();
const TOP_KEYS = ["schema", "sessions", "summary"].sort();

const exactKeys = (value, keys) => {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && actual.every((key, i) => key === keys[i]);
};
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function parseRow(row) {
  if (!plain(row) || !exactKeys(row, ROW_KEYS)) return null;
  for (const name of DIMENSIONS) {
    const value = row[name];
    const allowed = ENUMS[name];
    if (
      typeof value !== "string" ||
      (allowed ? !allowed.includes(value) : !PATTERNS[name].test(value))
    )
      return null;
  }
  const { latency } = row;
  if (
    !Array.isArray(latency) ||
    latency.length !== LATENCY_BUCKETS ||
    !latency.every((n) => Number.isInteger(n) && n >= 0 && n <= MAX_BUCKET_COUNT)
  )
    return null;
  const total = latency.reduce((sum, n) => sum + n, 0);
  return total > 0 ? { ...Object.fromEntries(DIMENSIONS.map((k) => [k, row[k]])), latency } : null;
}

// Returns { summary, rows } for a valid summary, otherwise null.
export function parseUsage(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !plain(body) ||
    !exactKeys(body, TOP_KEYS) ||
    body.schema !== SCHEMA_VERSION ||
    typeof body.summary !== "string" ||
    !UUID.test(body.summary) ||
    !Array.isArray(body.sessions) ||
    body.sessions.length < 1 ||
    body.sessions.length > MAX_ROWS
  )
    return null;
  const rows = body.sessions.map(parseRow);
  if (rows.includes(null)) return null;
  const sessions = rows.reduce((sum, row) => sum + row.latency.reduce((a, n) => a + n, 0), 0);
  return sessions > MAX_SUMMARY_SESSIONS ? null : { summary: body.summary, rows };
}
