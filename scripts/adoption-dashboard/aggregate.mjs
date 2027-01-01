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

// Combine all days at the finest grain before applying each view's threshold.
// A session with no displayed translation still contributes an error observation.
function usageCells(rows) {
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
  return [...cells.values()];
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

// A group needs five measured sessions regardless of timing. Keep only the
// overall results per code. A visible subtraction must not reveal a small
// complementary group when compared with the other dashboard totals.
function errorTable(cells, visibleRows) {
  const rows = cells.filter((cell) => cell.measuredSessions >= MIN_CELL);
  const measured = rows.reduce((sum, row) => sum + row.measuredSessions, 0);
  if (!measured) return [];
  // Subtracting counts for unrelated groups has no meaning. Only compare
  // totals when every measured session also appears in the usage counts.
  const visible = new Set(visibleRows);
  if (rows.every((row) => visible.has(row))) {
    const total = visibleRows.reduce((sum, row) => sum + sessionsOf(row), 0);
    if (total !== measured && total - measured < MIN_CELL) return [];
  }
  return ERROR_CODES.flatMap((code) => {
    const affected = rows.reduce((sum, row) => sum + row.errorCounts[code], 0);
    if (affected < MIN_CELL || (affected !== measured && measured - affected < MIN_CELL)) return [];
    return [{ code, affected, measured }];
  });
}

/** Builds every dashboard view; the result is the only usage data the page may carry. */
export function buildUsageViews({
  rows: allRows,
  summaries,
  dailyInstallations = [],
  monthlyInstallations = [],
}) {
  const cells = usageCells(allRows);
  const rows = cells.filter(
    (cell) => cell.latency.slice(0, LATENCY_LABELS.length).reduce((a, b) => a + b, 0) >= MIN_CELL,
  );
  const days = allRows.map((row) => row.day).sort();
  return {
    period: days.length ? { from: days[0], to: days.at(-1) } : null,
    activeDaily: dailyInstallations.map(({ day, activeInstallations, estimated }) => ({
      day,
      activeInstallations,
      ...(estimated ? { estimated: true } : {}),
    })),
    activeMonthly: monthlyInstallations.map(({ month, activeInstallations, estimated }) => ({
      month,
      activeInstallations,
      ...(estimated ? { estimated: true } : {}),
    })),
    deviceErrors: monthlyInstallations.flatMap(
      ({ month, activeInstallations: measured, affectedInstallations, estimated }) =>
        ERROR_CODES.flatMap((code) => {
          const affected = affectedInstallations[code];
          return affected >= MIN_CELL &&
            ((estimated && affected > measured) ||
              affected === measured ||
              measured - affected >= MIN_CELL)
            ? [{ month, code, affected, measured, ...(estimated ? { estimated: true } : {}) }]
            : [];
        }),
    ),
    ...(summaries.some((entry) => entry.coverage)
      ? {
          archivedSchema3Days: summaries
            .filter((entry) => ["schema3-only", "schema3-and-4"].includes(entry.coverage))
            .map((entry) => entry.day)
            .sort(),
        }
      : {}),
    acceptedSummaries: summaries.reduce((sum, day) => sum + day.summaries, 0),
    profileMix: countTable(rows, ["profile"]),
    choices: countTable(rows, ["routing", "profile"]),
    readerBySource: countTable(rows, ["source", "reader"]),
    languagePairs: countTable(rows, ["source", "target"]),
    backends: countTable(rows, ["backend"]),
    fallbacks: countTable(rows, ["fallback"]),
    latency: latencyTable(rows),
    errors: errorTable(cells, rows),
    versions: countTable(rows, ["version", "arch"]),
  };
}
