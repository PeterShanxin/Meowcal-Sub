import { ERROR_CODES } from "../../services/feedback/usage-schema.mjs";
import { LATENCY_LABELS, sessionsOf } from "./usage-export.mjs";

// Cells below this many reported sessions never leave this module.
export const MIN_CELL = 5;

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

// Suppression happens once, on the finest grain every view derives from. Every view is then an
// exact marginal of the same retained cells, so no total, difference or overlap between two views
// can reveal what was removed, and no view shows a count under MIN_CELL. A cell is kept only if
// both its sessions and its latency-recorded sessions reach MIN_CELL.
function retainedRows(rows) {
  const cells = new Map();
  for (const row of rows) {
    const id = JSON.stringify(DIMENSIONS.map((key) => row[key]));
    const cell = cells.get(id) ?? {
      ...row,
      day: row.day,
      latency: Array(7).fill(0),
      measuredSessions: 0,
      errorCounts: Object.fromEntries(ERROR_CODES.map((name) => [name, 0])),
    };
    cell.measuredSessions += row.measuredSessions ?? 0;
    for (const name of ERROR_CODES) cell.errorCounts[name] += row.errorCounts?.[name] ?? 0;
    row.latency.forEach((count, i) => (cell.latency[i] += count));
    cells.set(id, cell);
  }
  return [...cells.values()].filter(
    (cell) =>
      sessionsOf(cell) >= MIN_CELL &&
      cell.latency.slice(0, LATENCY_LABELS.length).reduce((a, b) => a + b, 0) >= MIN_CELL,
  );
}

function group(rows, keys) {
  const cells = new Map();
  for (const row of rows) {
    const values = keys.map((key) => row[key]);
    const id = JSON.stringify(values);
    const cell = cells.get(id) ?? { values, sessions: 0, latency: Array(7).fill(0) };
    cell.sessions += sessionsOf(row);
    row.latency.forEach((count, i) => (cell.latency[i] += count));
    cells.set(id, cell);
  }
  return [...cells.values()];
}

const visible = (cells) =>
  cells
    .filter((cell) => cell.sessions >= MIN_CELL)
    .sort((a, b) => b.sessions - a.sessions || a.values.join().localeCompare(b.values.join()));

function countTable(rows, keys) {
  return visible(group(rows, keys)).map(({ values, sessions }) => ({ values, sessions }));
}

/** Smallest bucket whose cumulative count reaches the rank; reports its upper bound. */
export function percentileBucket(latency, fraction) {
  const recorded = latency.slice(0, LATENCY_LABELS.length);
  const total = recorded.reduce((sum, count) => sum + count, 0);
  if (total === 0) return null;
  const rank = Math.ceil(fraction * total);
  let seen = 0;
  for (let i = 0; i < recorded.length; i++) {
    seen += recorded[i];
    if (seen >= rank) return LATENCY_LABELS[i];
  }
  return null;
}

function latencyTable(rows) {
  return visible(group(rows, ["reader", "arch"])).map(({ values, latency }) => {
    const recorded = latency.slice(0, LATENCY_LABELS.length).reduce((a, b) => a + b, 0);
    return {
      values,
      sessions: recorded,
      p50: percentileBucket(latency, 0.5),
      p95: percentileBucket(latency, 0.95),
    };
  });
}

// Originate every denominator from the same retained cells as the other views.
// A visible subtraction must not reveal a small legacy or unaffected group.
function errorTable(rows) {
  const total = rows.reduce((sum, row) => sum + sessionsOf(row), 0);
  const measured = rows.reduce((sum, row) => sum + row.measuredSessions, 0);
  if (measured < MIN_CELL || (measured !== total && total - measured < MIN_CELL)) return [];
  return ERROR_CODES.flatMap((code) => {
    const affected = rows.reduce((sum, row) => sum + row.errorCounts[code], 0);
    if (affected < MIN_CELL || (affected !== measured && measured - affected < MIN_CELL)) return [];
    return [{ code, affected, measured }];
  });
}

/** Builds every dashboard view; the result is the only usage data the page may carry. */
export function buildUsageViews({ rows: allRows, summaries }) {
  const rows = retainedRows(allRows);
  const days = allRows.map((row) => row.day).sort();
  return {
    period: days.length ? { from: days[0], to: days.at(-1) } : null,
    acceptedSummaries: summaries.reduce((sum, day) => sum + day.summaries, 0),
    profileMix: countTable(rows, ["profile"]),
    choices: countTable(rows, ["routing", "profile"]),
    readerBySource: countTable(rows, ["source", "reader"]),
    languagePairs: countTable(rows, ["source", "target"]),
    backends: countTable(rows, ["backend"]),
    fallbacks: countTable(rows, ["fallback"]),
    latency: latencyTable(rows),
    errors: errorTable(rows),
    versions: countTable(rows, ["version", "arch"]),
  };
}
