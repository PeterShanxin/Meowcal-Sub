// The only module that knows the shape of the usage receiver's export
// (services/feedback/USAGE_SCHEMA.md, schema 1). A new export shape changes here alone.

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
const SUPPORTED_SCHEMA = 1;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const isCount = (value) => Number.isSafeInteger(value) && value >= 0;

function parseRow(row, day) {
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
  return { ...Object.fromEntries(DIMENSIONS.map((key) => [key, row[key]])), latency };
}

/**
 * Returns rows with `day`, the nine dimensions and `latency`, plus the accepted-summary
 * count per day. A row's session count is the sum of its latency entries.
 */
export function parseUsageExport(text) {
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error("The usage export is not valid JSON.");
  }
  if (body?.schema !== SUPPORTED_SCHEMA || !Array.isArray(body.days)) {
    throw new Error(`Unsupported usage export; expected schema ${SUPPORTED_SCHEMA}.`);
  }
  const rows = [];
  const summaries = [];
  for (const entry of body.days) {
    if (!DAY.test(entry?.day) || !isCount(entry.summaries) || !Array.isArray(entry.sessions)) {
      throw new Error("The usage export has a malformed day.");
    }
    summaries.push({ day: entry.day, summaries: entry.summaries });
    for (const row of entry.sessions) rows.push({ day: entry.day, ...parseRow(row, entry.day) });
  }
  return { rows, summaries };
}

export const sessionsOf = (row) => row.latency.reduce((sum, count) => sum + count, 0);

export function mergeUsage(parts) {
  return {
    rows: parts.flatMap((part) => part.rows),
    summaries: parts.flatMap((part) => part.summaries),
  };
}
