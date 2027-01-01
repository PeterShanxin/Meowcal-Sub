// The only module that knows the shape of the usage receiver's export
// (services/feedback/USAGE_SCHEMA.md, schemas 1–4).
import { ERROR_CODES } from "../../services/feedback/usage-schema.mjs";

export const LATENCY_LABELS = ["< 500 ms", "< 1 s", "< 2 s", "< 4 s", "< 8 s", "≥ 8 s"];
// The seventh bucket counts sessions that recorded no latency.
const LATENCY_ENTRIES = LATENCY_LABELS.length + 1;
const DIMENSIONS = [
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
const SUPPORTED_SCHEMAS = [1, 2, 3, 4];
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

function parseRow(row, day, schema) {
  if (!row || typeof row !== "object") throw new Error(`Usage export day ${day} has a bad row.`);
  for (const key of DIMENSIONS) {
    if (typeof row[key] !== "string" || row[key] === "") {
      throw new Error(`Usage export day ${day} has a row without "${key}".`);
    }
  }
  const { latency } = row;
  if (!Array.isArray(latency) || latency.length !== LATENCY_ENTRIES || !latency.every(isCount)) {
    throw new Error(`Usage export day ${day} has a bad latency array.`);
  }
  const parsed = { ...Object.fromEntries(DIMENSIONS.map((key) => [key, row[key]])), latency };
  if (schema >= 2) {
    const { measuredSessions, errorCounts } = row;
    if (
      !isCount(measuredSessions) ||
      measuredSessions > sessionsOf(parsed) ||
      !errorCounts ||
      typeof errorCounts !== "object" ||
      Array.isArray(errorCounts) ||
      Object.keys(errorCounts).length !== ERROR_CODES.length ||
      !ERROR_CODES.every(
        (name) => isCount(errorCounts[name]) && errorCounts[name] <= measuredSessions,
      )
    )
      throw new Error("Invalid usage error counts or measured session denominator.");
    parsed.measuredSessions = measuredSessions;
    parsed.errorCounts = errorCounts;
  }
  return parsed;
}

/**
 * Returns rows with `day`, the nine dimensions and `latency`, plus the accepted-summary
 * count per day. A row's session count is the sum of its latency entries.
 */
function parseInstallations(value, schema) {
  if (value === null) return null;
  const estimated = schema === 4 && value?.estimated === true;
  if (
    !value ||
    (schema === 4 && typeof value.estimated !== "boolean") ||
    !isCount(value.activeInstallations) ||
    (!estimated && value.activeInstallations === 0) ||
    !value.affectedInstallations ||
    Object.keys(value.affectedInstallations).length !== ERROR_CODES.length ||
    !ERROR_CODES.every(
      (code) =>
        isCount(value.affectedInstallations[code]) &&
        (estimated || value.affectedInstallations[code] <= value.activeInstallations),
    )
  )
    throw new Error("Invalid installation counters.");
  return {
    activeInstallations: value.activeInstallations,
    affectedInstallations: value.affectedInstallations,
    ...(estimated ? { estimated: true } : {}),
  };
}

export function parseUsageExport(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error("The usage export is not valid JSON.");
  }
  if (!SUPPORTED_SCHEMAS.includes(body?.schema) || !Array.isArray(body.days)) {
    throw new Error(`Unsupported usage export; expected schema 1, 2, 3 or 4.`);
  }
  const rows = [];
  const summaries = [];
  const dailyInstallations = [];
  const monthlyInstallations = [];
  if (body.schema >= 3) {
    if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(body.month))
      throw new Error("Invalid usage export month.");
    const month = body.month;
    const total = parseInstallations(body.installations, body.schema);
    if (total) monthlyInstallations.push({ month, ...total });
  }
  const coverageValues = ["schema3-only", "all-reporting-schemas"];
  if (body.schema === 4) coverageValues.push("schema3-and-4");
  for (const entry of body.days) {
    if (!DAY.test(entry?.day) || !isCount(entry.summaries) || !Array.isArray(entry.sessions)) {
      throw new Error("The usage export has a malformed day.");
    }
    if (
      body.schema >= 3 &&
      entry.coverage !== undefined &&
      !coverageValues.includes(entry.coverage)
    )
      throw new Error("Invalid usage coverage.");
    summaries.push({
      day: entry.day,
      summaries: entry.summaries,
      ...(body.schema >= 3 && entry.coverage ? { coverage: entry.coverage } : {}),
    });
    if (body.schema >= 3) {
      if (!entry.day.startsWith(body.month + "-"))
        throw new Error("Invalid usage export day scope.");
      const total = parseInstallations(entry.installations, body.schema);
      if (total) dailyInstallations.push({ day: entry.day, ...total });
    }
    for (const row of entry.sessions)
      rows.push({ day: entry.day, ...parseRow(row, entry.day, body.schema) });
  }
  return {
    rows,
    summaries,
    ...(body.schema >= 3 ? { dailyInstallations, monthlyInstallations } : {}),
  };
}

export const sessionsOf = (row) => row.latency.reduce((sum, count) => sum + count, 0);

export function mergeUsage(parts) {
  return {
    rows: parts.flatMap((part) => part.rows),
    summaries: parts.flatMap((part) => part.summaries),
    dailyInstallations: parts.flatMap((part) => part.dailyInstallations ?? []),
    monthlyInstallations: parts.flatMap((part) => part.monthlyInstallations ?? []),
  };
}
