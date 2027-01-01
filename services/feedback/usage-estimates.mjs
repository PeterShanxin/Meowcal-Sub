import { ERROR_CODES } from "./usage-schema.mjs";
import { exportDeviceCounters } from "./usage-devices.mjs";

const errors = ERROR_CODES.map((_, index) => "e" + index);
const columns = ["devices", ...errors];

export function initEstimateCounters(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS usage_estimate_totals (
    period TEXT PRIMARY KEY, ${columns.map((column) => column + " INTEGER NOT NULL").join(", ")}
  )`);
}

// The client counts itself at most once per UTC period/category. No persistent
// identifier is accepted or stored. The ordinary summary dedupe covers retries.
export function acceptEstimateCounters(sql, { day, firstDay, firstMonth, dayErrors, monthErrors }) {
  for (const [period, first, codes] of [
    [day, firstDay, dayErrors],
    [day.slice(0, 7), firstMonth, monthErrors],
  ]) {
    sql.exec(
      `INSERT INTO usage_estimate_totals (period, ${columns.join(",")})
      VALUES (${Array(columns.length + 1).fill("?").join(",")})
      ON CONFLICT (period) DO UPDATE SET ${columns.map((column) => `${column}=${column}+excluded.${column}`).join(",")}`,
      period,
      Number(first),
      ...ERROR_CODES.map((code) => Number(codes.includes(code))),
    );
  }
}

// V4 export explicitly marks any mixed/estimated period. Historical v3
// counters are left intact, including existing period-specific digests.
export function exportEstimatedCounters(sql, period) {
  const legacy = exportDeviceCounters(sql, period);
  const estimated = sql
    .exec("SELECT devices, " + errors.join(", ") + " FROM usage_estimate_totals WHERE period=?", period)
    .toArray()[0];
  if (!estimated) return legacy && { ...legacy, estimated: false };
  return {
    activeInstallations: (legacy?.activeInstallations ?? 0) + estimated.devices,
    affectedInstallations: Object.fromEntries(
      ERROR_CODES.map((code, index) => [
        code,
        (legacy?.affectedInstallations[code] ?? 0) + estimated[errors[index]],
      ]),
    ),
    estimated: true,
  };
}
