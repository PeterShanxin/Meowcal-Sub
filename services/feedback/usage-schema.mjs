// Wire contract for opt-in usage summaries (ADR-0013). The receiver owns it:
// the app mirrors this file, and a new field needs a named product decision
// and a new SCHEMA_VERSION. USAGE_SCHEMA.md describes the same shape.

export const SCHEMA_VERSION = 5;
export const ERROR_CODES = [
  "CAPTURE_FAILED",
  "DISPLAY_CHANGED",
  "OCR_FAILED",
  "OVERLAY_SEND_FAILED",
  "TRANSLATION_FAILED",
  "TRANSLATION_TIMEOUT",
];

// New recognized tokens require an explicit receiver update. No free text
// from diagnostics, environments or third-party services enters schema 2.
const LANGUAGES = new Set(
  "zh-Hans zh-Hant yue en ja ko es fr de pt it nl cs pl tr vi ms id fil ru uk kk mn ar fa ur ug he th hi mr bn gu ta te km my bo".split(
    " ",
  ),
);
const READERS = new Set([
  "ppocr-v6",
  "windows-ocr",
  "unknown",
  "pack-korean",
  "pack-eslav",
  "pack-cyrillic",
  "pack-th",
  "pack-ta",
]);
const FALLBACKS = new Set([
  "none",
  "packMissing",
  "packCorrupt",
  "initFailed",
  "windowsLanguageMissing",
  "readerUnavailable",
]);
// Why a line that was to be translated ended without a translation.
export const MISSED_REASONS = ["timeout", "failed", "behind", "notReady"];
export const THEME_FAMILIES = ["sketch", "minimal", "classic"];
export const THEME_ORIGINS = ["default", "chosen", "kept", "switched", "returned"];
export const MAX_BODY_BYTES = 65_536;
export const MAX_ROWS = 256;
export const MAX_BUCKET_COUNT = 10_000;
export const MAX_SUMMARY_SESSIONS = 100_000;
export const MAX_LINES = 10_000_000;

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
const NEW_KEYS = [...ROW_KEYS, "errorCounts"].sort();
const LINE_ROW_KEYS = [...NEW_KEYS, "lines"].sort();
const LINE_KEYS = ["missed", "missedSessions", "recovered", "total"];
const TOP_KEYS = ["schema", "sessions", "summary"].sort();
const DEVICE_KEYS = [...TOP_KEYS, "installation"].sort();
const ESTIMATE_KEYS = [...TOP_KEYS, "contribution"].sort();
const LINE_TOP_KEYS = [...ESTIMATE_KEYS, "theme"].sort();
// A new current schema must not remove support for earlier wire formats.
const TOP_KEYS_BY_SCHEMA = new Map([
  [1, TOP_KEYS],
  [2, TOP_KEYS],
  [3, DEVICE_KEYS],
  [4, ESTIMATE_KEYS],
  [5, LINE_TOP_KEYS],
]);
const MONTH = /^\d{4}-(?:0[1-9]|1[0-2])$/;

const exactKeys = (value, keys) => {
  const actual = Object.keys(value).sort();
  return actual.length === keys.length && actual.every((key, i) => key === keys[i]);
};
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const count = (value, max) => Number.isInteger(value) && value >= 0 && value <= max;

// A line is shown at once, recovered by a retry, or missed for one reason.
function validLines(lines, sessions) {
  if (
    !plain(lines) ||
    !exactKeys(lines, LINE_KEYS) ||
    !count(lines.total, MAX_LINES) ||
    !count(lines.recovered, MAX_LINES) ||
    !plain(lines.missed) ||
    !exactKeys(lines.missed, [...MISSED_REASONS].sort()) ||
    !MISSED_REASONS.every((reason) => count(lines.missed[reason], MAX_LINES))
  )
    return false;
  const missed = MISSED_REASONS.reduce((sum, reason) => sum + lines.missed[reason], 0);
  return (
    lines.recovered + missed <= lines.total &&
    count(lines.missedSessions, Math.min(sessions, missed)) &&
    lines.missedSessions > 0 === missed > 0
  );
}

const validTheme = (theme) =>
  theme === null ||
  (plain(theme) &&
    exactKeys(theme, ["family", "origin"]) &&
    THEME_FAMILIES.includes(theme.family) &&
    THEME_ORIGINS.includes(theme.origin));

function parseRow(row, schema) {
  const keys = schema === 1 ? ROW_KEYS : schema < 5 ? NEW_KEYS : LINE_ROW_KEYS;
  if (!plain(row) || !exactKeys(row, keys)) return null;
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
  if (!total) return null;
  const parsed = { ...Object.fromEntries(DIMENSIONS.map((k) => [k, row[k]])), latency };
  if (schema >= 2) {
    const { errorCounts } = row;
    if (
      !LANGUAGES.has(row.source) ||
      !LANGUAGES.has(row.target) ||
      !READERS.has(row.reader) ||
      !FALLBACKS.has(row.fallback) ||
      !plain(errorCounts) ||
      !exactKeys(errorCounts, ERROR_CODES) ||
      !ERROR_CODES.every(
        (code) =>
          Number.isSafeInteger(errorCounts[code]) &&
          errorCounts[code] >= 0 &&
          errorCounts[code] <= total,
      )
    )
      return null;
    parsed.errorCounts = errorCounts;
  }
  if (schema >= 5) {
    if (!validLines(row.lines, total)) return null;
    parsed.lines = row.lines;
  }
  return parsed;
}

function parseContribution(value, rows) {
  if (
    !plain(value) ||
    !exactKeys(value, ["day", "dayErrors", "firstDay", "firstMonth", "monthErrors"]) ||
    typeof value.day !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.day) ||
    !Number.isFinite(Date.parse(value.day)) ||
    new Date(value.day).toISOString().slice(0, 10) !== value.day ||
    typeof value.firstDay !== "boolean" ||
    typeof value.firstMonth !== "boolean"
  )
    return null;
  const observed = new Set(
    ERROR_CODES.filter((code) => rows.some((row) => row.errorCounts[code] > 0)),
  );
  for (const codes of [value.dayErrors, value.monthErrors]) {
    if (
      !Array.isArray(codes) ||
      codes.length > ERROR_CODES.length ||
      new Set(codes).size !== codes.length ||
      codes.some((code) => !observed.has(code))
    )
      return null;
  }
  return value;
}

// Returns { summary, rows } for a valid summary, otherwise null.
export function parseUsage(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return null;
  }
  const topKeys = plain(body) ? TOP_KEYS_BY_SCHEMA.get(body.schema) : undefined;
  if (
    !topKeys ||
    !exactKeys(body, topKeys) ||
    typeof body.summary !== "string" ||
    !UUID.test(body.summary) ||
    !Array.isArray(body.sessions) ||
    body.sessions.length < 1 ||
    body.sessions.length > MAX_ROWS
  )
    return null;
  if (
    body.schema === 3 &&
    (!plain(body.installation) ||
      !exactKeys(body.installation, ["id", "month"]) ||
      typeof body.installation.id !== "string" ||
      !UUID.test(body.installation.id) ||
      typeof body.installation.month !== "string" ||
      !MONTH.test(body.installation.month))
  )
    return null;
  const rows = body.sessions.map((row) => parseRow(row, body.schema));
  if (rows.includes(null)) return null;
  const contribution = body.schema >= 4 ? parseContribution(body.contribution, rows) : null;
  if (body.schema >= 4 && !contribution) return null;
  if (body.schema >= 5 && !validTheme(body.theme)) return null;
  const sessions = rows.reduce((sum, row) => sum + row.latency.reduce((a, n) => a + n, 0), 0);
  return sessions > MAX_SUMMARY_SESSIONS
    ? null
    : {
        schema: body.schema,
        summary: body.summary,
        rows,
        ...(body.schema === 3 ? { installation: body.installation } : {}),
        ...(body.schema >= 4 ? { contribution } : {}),
        ...(body.schema >= 5 ? { theme: body.theme } : {}),
      };
}
