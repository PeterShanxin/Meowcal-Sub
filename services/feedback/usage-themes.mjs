// The theme in use, counted once per reporting installation and UTC period by
// the same first-report markers as the installation estimate.
export function initThemeCounters(sql) {
  sql.exec(`CREATE TABLE IF NOT EXISTS usage_themes (
    period TEXT NOT NULL, family TEXT NOT NULL, origin TEXT NOT NULL, devices INTEGER NOT NULL,
    PRIMARY KEY (period, family, origin)
  ) WITHOUT ROWID`);
}

export function acceptThemeCounters(sql, theme, { day, firstDay, firstMonth }) {
  if (!theme) return;
  for (const [period, first] of [
    [day, firstDay],
    [day.slice(0, 7), firstMonth],
  ]) {
    if (!first) continue;
    sql.exec(
      `INSERT INTO usage_themes (period, family, origin, devices) VALUES (?,?,?,1)
      ON CONFLICT (period, family, origin) DO UPDATE SET devices=devices+1`,
      period,
      theme.family,
      theme.origin,
    );
  }
}

export const exportThemeCounters = (sql, period) =>
  sql
    .exec(
      "SELECT family, origin, devices FROM usage_themes WHERE period=? ORDER BY family, origin",
      period,
    )
    .toArray();
