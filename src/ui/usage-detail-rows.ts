import { t } from "../i18n";

/** A name and what it holds: one fact to a row, and every field that is sent or kept. */
export type DetailRow = [name: string, text: string];

/** `counts` is false for who still shares in the scope of an earlier version. */
export function sentRows(counts: boolean): DetailRow[] {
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
      t("Session count, language pair, app version and processor type (x64 or ARM64)"),
    ],
    [
      t("Recognition"),
      t("Mode and how it was set (chosen, default or unknown), reader used and why it switched"),
    ],
    [t("Translation"), t("Time ranges and the processor used (CPU, GPU, NPU or unknown)")],
    errors,
  ];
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

export function keptRows(counts: boolean): DetailRow[] {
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
