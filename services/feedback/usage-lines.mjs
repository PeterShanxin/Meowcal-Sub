import { DIMENSIONS, MISSED_REASONS } from "./usage-schema.mjs";

// What became of the subtitle lines of schema 5 sessions, per day and dimension
// set. Totals only, kept long term like the other counts of this scope.
const missed = MISSED_REASONS.map((_, i) => "m" + i);
const columns = ["sessions", "total", "recovered", "missed_sessions", ...missed];

export function initLineCounters(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS usage_lines (
    day TEXT NOT NULL, ${DIMENSIONS.map((d) => d + " TEXT NOT NULL").join(", ")},
    ${columns.map((c) => c + " INTEGER NOT NULL").join(", ")},
    PRIMARY KEY (day, ${DIMENSIONS.join(", ")})
  ) WITHOUT ROWID`);
}

export function acceptLineCounters(sql, rows, day) {
  const all = ["day", ...DIMENSIONS, ...columns];
  for (const { lines, latency, ...row } of rows) {
    sql.exec(
      `INSERT INTO usage_lines (${all.join(",")}) VALUES (${all.map(() => "?").join(",")})
      ON CONFLICT (day, ${DIMENSIONS.join(",")}) DO UPDATE SET
      ${columns.map((c) => `${c}=${c}+excluded.${c}`).join(",")}`,
      day,
      ...DIMENSIONS.map((d) => row[d]),
      latency.reduce((sum, n) => sum + n, 0),
      lines.total,
      lines.recovered,
      lines.missedSessions,
      ...MISSED_REASONS.map((reason) => lines.missed[reason]),
    );
  }
}

// Returns a lookup for one day's rows. Null means that no session measured lines.
export function exportLineCounters(sql, day) {
  const key = (row) => JSON.stringify(DIMENSIONS.map((d) => row[d]));
  const counted = new Map(
    sql
      .exec("SELECT * FROM usage_lines WHERE day=?", day)
      .toArray()
      .map((row) => [
        key(row),
        {
          sessions: row.sessions,
          total: row.total,
          recovered: row.recovered,
          missedSessions: row.missed_sessions,
          missed: Object.fromEntries(MISSED_REASONS.map((reason, i) => [reason, row[missed[i]]])),
        },
      ]),
  );
  return (row) => counted.get(key(row)) ?? null;
}
