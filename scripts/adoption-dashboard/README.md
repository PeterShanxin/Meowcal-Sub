# Adoption Dashboard

A maintainer-only tool for OCR and language decisions ([ADR-0013](../../docs/adr/0013-runtime-diagnostics-and-opt-in-usage.md)). It writes one self-contained HTML page from up to three sources. It has no dependencies beyond Node and, for GitHub data, the GitHub CLI.

## Run

```powershell
$env:MEOWCAL_FEEDBACK_URL = "https://<receiver origin>"
$env:USAGE_EXPORT_TOKEN = "<export credential>"   # environment only; never an argument
node scripts/adoption-dashboard/index.mjs --out "$env:LOCALAPPDATA\meowcal-sub\adoption\2026-12.html" `
  --usage-month 2026-12 --github --partner-csv "$env:LOCALAPPDATA\meowcal-sub\adoption\partner-center.csv"
```

| Option                  | Source                                                                                              |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| `--usage-month YYYY-MM` | Gets `/v3/usage/export/{month}`, falling back to v2 and then v1 on 404. Repeatable.                         |
| `--usage-file <file>`   | A saved export. Repeatable; months are merged.                                                      |
| `--github`              | Download counts per asset for `vX.Y.Z` releases, through `gh api` (uses your `gh` login).           |
| `--partner-csv <file>`  | An optional Partner Center export ([#341](https://github.com/PeterShanxin/Meowcal-Sub/issues/341)). |

Any source may be omitted. The parser for the receiver's export lives in `usage-export.mjs` and follows `services/feedback/USAGE_SCHEMA.md`; a new export shape changes only that file.

## Where files live

Keep exports, CSVs and generated pages in a private folder such as `%LOCALAPPDATA%\meowcal-sub\adoption\`. The tool refuses any input or output path inside the repository, so nothing it reads or writes can be committed by accident.

## Privacy rules

- The export token is read from `USAGE_EXPORT_TOKEN` only, is sent only over HTTPS, and is never stored or written to the page.
- Combine all nine dimensions across days before applying thresholds. Usage and latency views require five timed sessions per combination. The error table separately requires five sessions measured for errors per combination, including sessions without any displayed translation or timing. Only totals per code enter that table and its embedded data.
- Each view states its unit. Usage counts are reported sessions from opted-in apps; accepted summaries are uploads. Neither is a count of people, installations or active users. Separate installation totals from v3 and v4 are shown: v4 values are estimated from local first-report markers, not persistent device identifiers. A lost first report can cause estimated errors to exceed the active estimate; the page omits an invalid share.
- Usage, GitHub and Partner Center data stay in separate sections. Store and GitHub counts are never added together.
- [Schema 2](../../services/feedback/USAGE_SCHEMA.md) counts only six fixed issues during translation. Each share divides affected sessions by measured schema 2 sessions in the combinations retained for error reporting. Repeats of a code count once per session and the codes may overlap. Legacy data adds no error observations. Small affected or complementary groups are hidden. A missing row does not mean zero errors.
- No download attempts are measured. A future Core event would have to distinguish uncached transfers, retries and terminal outcomes after consent. Do not infer a failure rate from installs, release downloads or translation sessions.
- Latency percentiles are read from the fixed buckets: p50 and p95 are the upper bound of the bucket that contains the percentile, over sessions that recorded a latency.
