import { ERROR_CODES } from "./usage-schema.mjs";

const errors = ERROR_CODES.map((_, i) => "e" + i);
const columns = ["devices", ...errors];

export function initDeviceCounters(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS usage_device_seen (
    period TEXT NOT NULL, digest TEXT NOT NULL, mask INTEGER NOT NULL,
    PRIMARY KEY (period, digest)
  ) WITHOUT ROWID`);
  sql.exec(`CREATE TABLE IF NOT EXISTS usage_device_totals (
    period TEXT PRIMARY KEY, ${columns.map((c) => c + " INTEGER NOT NULL").join(", ")}
  )`);
}

// Digests are period-specific: no common key between a daily and monthly row.
export async function deviceObservation(usage, day) {
  const month = day.slice(0, 7);
  if (!usage.installation || usage.installation.month !== month) return [];
  const mask = ERROR_CODES.reduce(
    (value, code, i) => value | (usage.rows.some((row) => row.errorCounts[code] > 0) ? 1 << i : 0),
    0,
  );
  return Promise.all(
    [day, month].map(async (period) => {
      const bytes = new TextEncoder().encode(period + ":" + usage.installation.id);
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      const digest = Array.from(hash, (byte) => byte.toString(16).padStart(2, "0")).join("");
      return { period, digest, mask };
    }),
  );
}

// Called within the same transaction as the session counters and summary dedupe.
export function acceptDeviceCounters(sql, observations) {
  for (const { period, digest, mask } of observations) {
    const before = sql
      .exec("SELECT mask FROM usage_device_seen WHERE period=? AND digest=?", period, digest)
      .toArray()[0];
    const oldMask = before?.mask ?? 0;
    const newBits = mask & ~oldMask;
    if (before && !newBits) continue;
    sql.exec(
      `INSERT INTO usage_device_seen (period, digest, mask) VALUES (?,?,?)
      ON CONFLICT (period, digest) DO UPDATE SET mask=excluded.mask`,
      period,
      digest,
      oldMask | mask,
    );
    sql.exec(
      `INSERT INTO usage_device_totals (period, ${columns.join(",")})
      VALUES (${Array(columns.length + 1)
        .fill("?")
        .join(",")})
      ON CONFLICT (period) DO UPDATE SET ${columns.map((c) => `${c}=${c}+excluded.${c}`).join(",")}`,
      period,
      before ? 0 : 1,
      ...errors.map((_, i) => Number(Boolean(newBits & (1 << i)))),
    );
  }
}

export function pruneDeviceCounters(sql, day) {
  // Only the live day/month can gain observations. Preserve anonymous totals.
  sql.exec("DELETE FROM usage_device_seen WHERE period NOT IN (?,?)", day, day.slice(0, 7));
}

export function exportDeviceCounters(sql, period) {
  const row = sql
    .exec(
      "SELECT devices, " + errors.join(",") + " FROM usage_device_totals WHERE period=?",
      period,
    )
    .toArray()[0];
  return row
    ? {
        activeInstallations: row.devices,
        affectedInstallations: Object.fromEntries(
          ERROR_CODES.map((code, i) => [code, row[errors[i]]]),
        ),
      }
    : null;
}
