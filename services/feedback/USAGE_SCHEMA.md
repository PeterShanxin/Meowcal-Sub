# Usage summary schema, versions 1–5

The receiver owns this schema. A new field needs a named product decision and a new `schema`
number. Update the schema 2 allowlists before adding readers, fallback reasons or language tags.
[`usage-schema.mjs`](usage-schema.mjs) is the validator and the source of the limits below.

## Request

`POST /v2/usage` (legacy `POST /v1/usage`) with `Content-Type: application/json` and an exact `Content-Length` (at most
65,536 bytes). The body is a UTF-8 JSON object with exactly these fields; any other field is rejected.

| Field      | Value                                                                                                                                                         |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schema`   | The integer `2` or `1` matching the route.                                                                                                                                              |
| `summary`  | A random v4 UUID for this summary. A client reuses it when retrying the same summary and generates a new one for the next. It is not tied to an installation. |
| `sessions` | 1 to 256 rows.                                                                                                                                                |

Each row counts sessions that share every dimension. Both versions require the
following fields. Schema 2 additionally requires `errorCounts` as specified below.
The receiver accepts only explicitly listed public versions. See the
[release and QA controls](README.md#usage-statistics-unreleased).

| Field              | Value                                                                                              |
| ------------------ | -------------------------------------------------------------------------------------------------- |
| `version`          | App version `major.minor.patch`, each part 0-9999 without leading zeros.                           |
| `arch`             | `x64` or `arm64`.                                                                                  |
| `source`, `target` | Registry language tag: 2-3 letters followed by up to three subtags of 2-8 letters or digits.       |
| `profile`          | `automatic`, `compatibility` or `custom`.                                                          |
| `reader`           | Actual OCR reader id: a letter, then letters, digits, `.`, `_` or `-`, at most 40 characters.      |
| `routing`          | Origin of the Profile choice: `user`, `default` or `unknown`.                                      |
| `backend`          | `cpu`, `gpu`, `npu` or `unknown`.                                                                  |
| `fallback`         | `none`, or a fallback reason code in the same format as `reader`.                                  |
| `latency`          | Seven integers, 0-10,000 each, with at least one above zero. Session counts by end-to-end latency. |

Latency buckets, in order: under 500 ms, under 1 s, under 2 s, under 4 s, under 8 s, 8 s or more, and
sessions that recorded no latency. A row's session count is the sum of its `latency` entries. One
summary holds at most 100,000 sessions. Rows may repeat a dimension combination, and summaries may
differ in size; the receiver adds everything.

### Schema 2 session errors

See the [synthetic example](usage-example.v2.json). Schema 2 restricts language
tags, reader IDs and fallback reasons to fixed values in the validator. The
`errorCounts` object contains exactly six named integers, each between zero and
the sum of the row's seven latency counts, inclusive.

| Code | Affected session |
| --- | --- |
| `CAPTURE_FAILED` | A capture failed. |
| `DISPLAY_CHANGED` | The display configuration changed during capture. |
| `OCR_FAILED` | Text recognition failed. |
| `OVERLAY_SEND_FAILED` | Sending an update to the overlay failed. |
| `TRANSLATION_FAILED` | A translation failed. |
| `TRANSLATION_TIMEOUT` | A translation timed out. |

Each code counts a session at most once, even for repeated failures. A session can
contribute to several codes. Exclude raw errors, paths, payloads, arbitrary codes
and free text. No install or download attempts are measured. Schema 1 omits the
field and contributes no observations to error statistics.

## Responses

| Status                          | Meaning                                                                  |
| ------------------------------- | ------------------------------------------------------------------------ |
| 200 `{"accepted":true}`         | Counted, or already counted (same `summary`, retried within eight days). |
| 400 `{"error":"USAGE_INVALID"}` | Invalid payload. Do not retry unchanged.                                 |
| 413 / 415                       | Bad `Content-Length` or `Content-Type`.                                  |
| 429                             | Rate limit or a daily bound. Retry later with the same `summary`.        |
| 503                             | Receiver unavailable or version unlisted. Retry later.                     |

## Export

`GET /v2/usage/export/{YYYY-MM}` with the export bearer credential returns schema
2, with all accepted sessions in `latency`. Each row additionally includes
`measuredSessions` (schema 2 sessions only) and `errorCounts` (the six totals).
For each code divide affected sessions by the matching `measuredSessions`.
When that is zero there is no measurement. Do not sum different codes.

The legacy `GET /v1/usage/export/{YYYY-MM}` projects the same sessions onto
the original shape, omitting both additional fields. Example output follows.

```json
{
  "schema": 1,
  "days": [
    {
      "day": "2026-12-12",
      "summaries": 2,
      "sessions": [
        { "version": "0.16.0", "arch": "arm64", "...": "...", "latency": [1, 2, 0, 0, 0, 0, 0] }
      ]
    }
  ]
}
```

`day` is the UTC day of acceptance. `summaries` counts accepted summaries, and `sessions` rows
carry the summed counts. Neither measures active users.

## Schema 3 (legacy): installation counts

`POST /v3/usage` accepts the schema 2 session fields plus exactly one additional
top-level object `installation: { "month": "YYYY-MM", "id": "<random v4 UUID>" }`.
Its month is the UTC calendar month. The client may only create the random identifier after the visible notice or explicit Settings enablement. The client replaces the random identifier at
the next month, not based on any physical hardware, account or fingerprint.
No earlier schema gains a measurement for this field.

The receiver adds the same session totals as schema 2. If the acceptance month
matches the token month, it also counts one active reporting installation per
UTC acceptance day and calendar month, and one affected installation per error
code in each period. A duplicate summary changes neither total. For mismatch
or legacy summaries the installation cohort is unmeasured, not zero.

`GET /v3/usage/export/{YYYY-MM}` extends schema 2 with an `installations` object
at month and day level, containing `activeInstallations` and
`affectedInstallations` (six integer counters), or null when unmeasured.
It never includes identifiers. Period-scoped membership hashes and error bits
are pruned when their day or month ends; the installation totals and new schema 3 session aggregates are kept long term. Schema 1/2 submissions retain their original 13-month window. Exports older than that window include only schema 3 aggregates, not the expired legacy contribution. Each v3 day has a `coverage` value (`all-reporting-schemas` for recent days, `schema3-only` for archived days). This is metadata only; older schema exports retain their original shape. Do not add daily active counts to estimate monthly reach, or
combine them with legacy, Microsoft Store or GitHub user counts.


## Schema 4: identifier-free estimated installation counts

`POST /v4/usage` uses the same fixed session rows as schema 2 and a single
`contribution` object instead of the schema 3 installation code. The top-level
keys are exactly `schema`, `summary`, `sessions`, and `contribution`.
No installation identifier, even a rotating/random one, is accepted. See the
[synthetic example](usage-example.v4.json).

| Contribution field | Value |
| --- | --- |
| `day` | Original UTC report date in YYYY-MM-DD, no future dates and at most seven days before acceptance. |
| `firstDay` | Boolean: first reserved contribution for the UTC day on this installation. |
| `firstMonth` | Boolean: first reserved contribution for the UTC calendar month on this installation. |
| `dayErrors` | Array of distinct named error codes observed in this summary and not already contributed for this UTC day. |
| `monthErrors` | Same for the UTC month. |

The app persists only local period/error flags before reserving the request.
A retry uses the original date, contribution and one-time summary UUID. Internal exact-body tests verify preparation does not reserve first flags. Turning sharing off clears pending
reports, local flags and any obsolete monthly identifier; nothing is collected
while sharing is off. Old stored identifiers are removed without changing the
user's prior choice, and obsolete queued data is not re-keyed or transmitted.
The receiver discards the body, keeps the per-summary receipt for eight days,
and adds only period counters in the same transaction as session/receipt
deduplication. V4 sessions and contribution counts go to the original UTC report
day, not the arrival day. V1–3 retain their original behavior.

The counts are estimates of reporting installations, not unique people or
physical hardware. Reinstalling, clearing local state, opting out and back in,
or moving from old schema 3 to 4 can over-count a period; missing/expired first
reports can under-count a period or cause an error count above the active
estimate. Never cap, normalize, or infer percentages from an invalid denominator.
A period with zero estimated active installations is not equivalent to no data.

`GET /v4/usage/export/{YYYY-MM}` is authenticated exactly like v3; period
`installations` contains `activeInstallations`, `affectedInstallations` and
`estimated` (true if any v4 data contributed; false if only legacy v3 counters
exist), or null when unmeasured. It sums legacy and v4 estimates transparently
and never returns a device or summary identifier. Legacy v1–3 export shapes and
the legacy v3 membership retention remain intact. V4 has a separate archive;
older v4 exports use the combined schema 3/4 aggregates with
`coverage: "schema3-and-4"`. Recent coverage remains
`all-reporting-schemas`. Archive rows contain only counters. No old identifier
records are migrated or deleted by this protocol change.

## Schema 5: missed subtitle lines and the theme

`POST /v5/usage` takes the schema 4 fields, one `lines` object in every row and one top-level
`theme`. See the [synthetic example](usage-example.v5.json). Only an installation that turned sharing
on, or agreed on Home, in a version that describes these fields sends schema 5. Others keep sending the
schema they agreed to.

| `lines` field | Value |
| --- | --- |
| `total` | Lines that the app decided to translate. A line counts once, however often it is retried. |
| `recovered` | Lines shown after a failed attempt. |
| `missed` | Lines that ended without a translation, by the reason of the last attempt: `timeout`, `failed`, `behind`, `notReady`. |
| `missedSessions` | Sessions of the row with at least one missed line. |

Each is an integer from 0 to 10,000,000. `recovered` and `missed` together stay within `total`, and
`missedSessions` is above zero exactly when a line was missed.

- `timeout`: the engine did not answer in time.
- `failed`: the engine or the overlay reported an error, or the answer was unusable.
- `behind`: translation fell so far behind that the app skipped ahead.
- `notReady`: the engine was starting, recovering or absent, including lines shown in the original only.

Not counted: a line still waiting when the session stopped or its area moved, a partial line that a
longer one replaced, and every session that translates all text instead of subtitles.
Text that was never recognized, that the subtitle rules held back, or that was read only once is unknown
to the app. Call the result the missed share of recognized lines, never of all subtitles.

`theme` is `null` when the app does not know it yet, or an object with exactly two keys:

| `theme` field | Value |
| --- | --- |
| `family` | `sketch`, `minimal` or `classic`. |
| `origin` | `default`, `chosen`, `kept`, `switched` or `returned`. |

The receiver counts a theme once per UTC day when `firstDay` is set and once per month when
`firstMonth` is set, so the totals are estimates with the same limits as the installation counts.

`GET /v5/usage/export/{YYYY-MM}` extends the schema 4 export. Every session row has `lines` with the
four fields above and `sessions`, the schema 5 sessions behind them, or `null` when none reported.
The month and each day have `themes`, a list of `family`, `origin` and `devices`. The totals are kept
long term. Older days use `coverage: "schema3-and-later"`. Exports of earlier schemas include the sessions of
schema 5 reports in their own shape; the archive behind older schema 4 exports does too.
