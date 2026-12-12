# Usage summary schema, versions 1 and 2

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
