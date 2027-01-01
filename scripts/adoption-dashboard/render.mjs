import { MIN_CELL } from "./aggregate.mjs";

const escapeHtml = (value) =>
  String(value).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );

const number = (value) => value.toLocaleString("en-US");
const table = (headers, rows) =>
  rows.length
    ? `<table><thead><tr>${headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("")}</tr></thead>` +
      `<tbody>${rows.map((row) => `<tr>${row.map((c) => `<td>${escapeHtml(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`
    : '<p class="empty">Nothing to show.</p>';

const section = (title, unit, body) =>
  `<section><h2>${escapeHtml(title)}</h2><p class="unit">Unit: ${escapeHtml(unit)}</p>${body}</section>`;

const countView = (title, labels, cells) =>
  section(
    title,
    "reported sessions",
    table(
      [...labels, "Reported sessions"],
      cells.map((c) => [...c.values, number(c.sessions)]),
    ),
  );

function usageSections(usage) {
  if (!usage) return '<p class="empty">No usage export was supplied.</p>';
  return [
    section(
      "Coverage",
      "accepted summaries; UTC reporting days",
      `<p>${number(usage.acceptedSummaries)} accepted summaries` +
        (usage.period
          ? ` from ${escapeHtml(usage.period.from)} to ${escapeHtml(usage.period.to)}.`
          : ".") +
        " A summary is one upload from a reporting app, not a person or an installation.</p>" +
        ((usage.archivedSchema3Days ?? []).length
          ? "<p>Older data contains only schema 3 and 4 reports; legacy reports expire after 13 months. Do not compare those totals directly with recent mixed-schema data.</p>"
          : "<p>Legacy reports expire after 13 months; schema 3 and 4 aggregates remain available long term.</p>"),
    ),
    section(
      "Active reporting installations",
      "UTC periods; schema 3 and 4 reporting installations only. Schema 4 uses local first-report markers and counts are estimates; lost reports and reinstalls can affect totals. The first reporting month and current month may be incomplete. Monthly counts are not sums of daily counts.",
      table(
        ["Day", "Installations"],
        (usage.activeDaily ?? []).map((row) => [
          row.day,
          (row.estimated ? "≈ " : "") + number(row.activeInstallations),
        ]),
      ) +
        table(
          ["Month", "Installations"],
          (usage.activeMonthly ?? []).map((row) => [
            row.month,
            (row.estimated ? "≈ " : "") + number(row.activeInstallations),
          ]),
        ),
    ),
    section(
      "Installations affected by errors",
      "Per-month error counts; estimates may exceed active estimates if first reports were lost. Small groups are omitted.",
      table(
        ["Month", "Error", "Affected", "Active", "Share"],
        (usage.deviceErrors ?? []).map((row) => [
          row.month,
          row.code,
          (row.estimated ? "≈ " : "") + number(row.affected),
          (row.estimated ? "≈ " : "") + number(row.measured),
          row.measured > 0 && row.affected <= row.measured
            ? ((row.affected / row.measured) * 100).toFixed(1) + "%"
            : "—",
        ]),
      ),
    ),
    countView("Profile mix", ["Profile"], usage.profileMix),
    countView("Automatic vs explicit choices", ["Origin of choice", "Profile"], usage.choices),
    countView(
      "Actual OCR engine and pack per source language",
      ["Source", "Reader"],
      usage.readerBySource,
    ),
    countView("Language pairs", ["Source", "Target"], usage.languagePairs),
    countView("Translation backend mix", ["Backend"], usage.backends),
    countView("Fallback reasons", ["Fallback"], usage.fallbacks),
    section(
      "Latency by reader and architecture",
      "sessions that recorded a latency; p50 and p95 are upper bounds of the fixed bucket that holds the percentile",
      table(
        ["Reader", "Architecture", "Sessions with latency", "p50", "p95"],
        usage.latency.map((c) => [...c.values, number(c.sessions), c.p50, c.p95]),
      ),
    ),
    section(
      "Session errors",
      "affected sessions per code divided by measured schema 2 or 3 sessions. Groups need five measured sessions, including sessions without a translation or timing. A session counts once per code and can have several codes.",
      table(
        ["Session error code", "Affected sessions", "Measured sessions", "Share"],
        usage.errors.map(({ code, affected, measured }) => [
          code,
          number(affected),
          number(measured),
          ((affected / measured) * 100).toFixed(1) + "%",
        ]),
      ),
    ),
    countView("Versions", ["Version", "Architecture"], usage.versions),
  ].join("");
}

function githubSection(github) {
  if (!github) return '<p class="empty">No GitHub release data was supplied.</p>';
  return (
    section(
      "Downloads by channel and kind",
      "GitHub downloads (HTTP requests for an asset, including updater checks and re-downloads)",
      table(
        ["Channel", "Kind", "Downloads"],
        github.byChannel.map((c) => [...c.values, number(c.downloads)]),
      ),
    ) +
    section(
      "Downloads per asset",
      "GitHub downloads",
      table(
        ["Release", "Channel", "Asset", "Downloads"],
        github.assets.map((a) => [a.release, a.channel, a.asset, number(a.downloads)]),
      ),
    )
  );
}

function storeSection(store) {
  if (!store) return '<p class="empty">No Partner Center CSV was supplied.</p>';
  return section(
    "Partner Center export",
    "as exported by Partner Center; see the column names for each unit",
    table(store.columns, store.rows),
  );
}

// "<" is escaped so no embedded value can close the script element.
const embed = (data) => JSON.stringify(data).replace(/</g, "\\u003c");

const STYLE = `body{font:15px/1.5 system-ui,sans-serif;margin:2rem auto;max-width:60rem;padding:0 1rem;color:#1d2125}
h2{margin-top:2rem}.unit{color:#5a6570;margin:.2rem 0 .6rem}table{border-collapse:collapse;width:100%}
th,td{border-bottom:1px solid #d5dae0;padding:.3rem .6rem;text-align:left}td:last-child{font-variant-numeric:tabular-nums}
.empty{color:#5a6570}.banner{background:#f4f6f8;border-left:4px solid #3b6ea5;padding:.6rem 1rem}`;

/** `model` holds already-suppressed views; the page carries nothing else. */
export function renderDashboard({ usage, github, store, generatedAt }) {
  const data = { usage, github, store };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'none'">
<title>Meowcal Sub adoption dashboard</title><style>${STYLE}</style></head><body>
<h1>Meowcal Sub adoption dashboard</h1>
<p class="banner">Private, maintainer only. Generated ${escapeHtml(generatedAt)}. Counts cover reporting apps only and are not active users.
Cells under ${MIN_CELL} reported sessions are removed. The three sources below are separate: Store and GitHub counts are never added.</p>
<h2>Usage statistics</h2>${usageSections(usage)}
<h2>GitHub releases</h2>${githubSection(github)}
<h2>Microsoft Store (Partner Center)</h2>${storeSection(store)}
<script type="application/json" id="dashboard-data">${embed(data)}</script>
</body></html>
`;
}
