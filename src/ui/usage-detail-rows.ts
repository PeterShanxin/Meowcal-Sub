import { t } from "../i18n";

/** A name and what it holds: one fact to a row, and every field that is sent or kept. */
export type DetailRow = [name: string, text: string];

/** What sharing covers: each version that asked described one scope, and a later one adds to it. */
export type UsageScope = "sessions" | "counts" | "lines";

export function sentRows(scope: UsageScope): DetailRow[] {
  const counts = scope !== "sessions";
  const errors: DetailRow = [
    t("Errors"),
    counts
      ? t(
          "Sessions with capture, display, recognition, translation, timeout or overlay errors, and whether each is the first that day or month",
        )
      : t("Sessions with capture, display, recognition, translation, timeout or overlay errors"),
  ];
  const rows: DetailRow[] = [
    [
      t("App usage"),
      scope === "lines"
        ? t(
            "Session count, language pair, app version, theme and how it was set, and processor type (x64 or ARM64)",
          )
        : t("Session count, language pair, app version and processor type (x64 or ARM64)"),
    ],
    [
      t("Recognition"),
      t("Mode and how it was set (chosen, default or unknown), reader used and why it switched"),
    ],
    [t("Translation"), t("Time ranges and the processor used (CPU, GPU, NPU or unknown)")],
    errors,
  ];
  if (scope === "lines") {
    rows.push([
      t("Subtitle lines"),
      t(
        "Lines translated, recovered by a retry or missed, why they were missed, and sessions with missed lines",
      ),
    ]);
  }
  if (counts) {
    rows.push([
      t("Active devices"),
      t(
        "Report date, and whether it is the first that day or month (UTC). An estimate: missed reports, reinstalling or re-enabling change it",
      ),
    ]);
  }
  return rows;
}

export function keptRows(scope: UsageScope): DetailRow[] {
  const counts = scope !== "sessions";
  return [
    [t("How often"), t("At most once every 24 hours, for sessions started while sharing is on")],
    [
      t("Retries"),
      t("A format version and a random number in each report, so that none counts twice"),
    ],
    [t("Turning it off"), t("Anytime in Settings → Privacy, which also cancels unsent statistics")],
    [
      t("Kept on this PC"),
      t("Session records for 7 days, for feedback; in memory only while logging is off"),
    ],
    [
      t("Kept on our server"),
      counts
        ? t("Totals long term, report numbers for 8 days")
        : t("Daily totals for 13 months, report numbers for 8 days"),
    ],
  ];
}
